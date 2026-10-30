//! Upload job state machine: `upload_jobs`, `upload_job_events` and transitions.
//!
//! Frozen contract (agent C, wave 1):
//! - `upload_jobs.status` uses `queued | processing | ready | rejected | failed`.
//! - `videos.status` keeps the existing enum names `pending | processing | ready |
//!   rejected | failed`; `pending ≡ queued` is the documented mapping between both
//!   tables (`UploadJobStatus::video_status_str`).
//! - Every transition writes `videos.status`, `upload_jobs.status` and an
//!   `upload_job_events` row in a single transaction; callers publish the matching
//!   [`crate::core::types::UploadJobEvent`] on `AppState.job_events` afterwards.

use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};
use tracing::{debug, warn};
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::types::UploadJobEvent;

/// Statuses of the upload job state machine (`queued → processing → ready|rejected|failed`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UploadJobStatus {
    Queued,
    Processing,
    Ready,
    Rejected,
    Failed,
}

impl UploadJobStatus {
    /// Canonical string stored in `upload_jobs.status` and published/streamed via SSE.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Processing => "processing",
            Self::Ready => "ready",
            Self::Rejected => "rejected",
            Self::Failed => "failed",
        }
    }

    /// Mapping onto the existing `videos.status` enum names (`pending ≡ queued`).
    pub const fn video_status_str(self) -> &'static str {
        match self {
            Self::Queued => "pending",
            Self::Processing => "processing",
            Self::Ready => "ready",
            Self::Rejected => "rejected",
            Self::Failed => "failed",
        }
    }

    /// Terminal states stop the state machine.
    pub const fn is_terminal(self) -> bool {
        matches!(self, Self::Ready | Self::Rejected | Self::Failed)
    }
}

/// Row of `upload_jobs` as loaded by the status/ticket/SSE endpoints.
#[derive(Debug, Clone)]
pub struct UploadJobRow {
    pub id: String,
    pub video_id: String,
    pub user_id: String,
    pub status: String,
    pub error_message: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Row of `upload_job_events` used for the SSE catch-up replay.
#[derive(Debug, Clone)]
pub struct JobEventRow {
    pub status: String,
    pub detail: Option<String>,
    pub at: i64,
}

/// Description of one state transition to apply atomically.
#[derive(Debug, Clone)]
pub struct TransitionSpec {
    pub job_status: UploadJobStatus,
    /// Error message stored on `videos`/`upload_jobs` (only terminal reject/fail paths).
    pub error_message: Option<String>,
    /// Detail stored on the `upload_job_events` row (e.g. rejection reason).
    pub detail: Option<String>,
    /// When set, the transition only applies if `videos.status` still matches (guards).
    pub only_if_video_status: Option<&'static str>,
}

impl TransitionSpec {
    /// Convenience constructor for a plain status transition without detail/guard.
    pub fn new(job_status: UploadJobStatus) -> Self {
        Self {
            job_status,
            error_message: None,
            detail: None,
            only_if_video_status: None,
        }
    }
}

/// Outcome of an applied transition, ready to be published on the event bus.
#[derive(Debug, Clone)]
pub struct TransitionOutcome {
    pub job_id: String,
    pub user_id: String,
    pub video_id: String,
    pub status: UploadJobStatus,
    pub detail: Option<String>,
}

/// Inserts a new job row plus its initial event inside the caller's transaction.
///
/// Used by (a) `POST /api/videos/upload/complete` for fresh uploads and
/// (b) the startup recovery for legacy videos without a job row.
pub async fn insert_job_conn(
    conn: &mut SqliteConnection,
    video_id: &str,
    user_id: &str,
    status: UploadJobStatus,
    detail: Option<&str>,
    at: i64,
) -> Result<String, sqlx::Error> {
    let job_id = Uuid::new_v4().to_string();

    sqlx::query!(
        r#"
        INSERT INTO upload_jobs (id, video_id, user_id, status, error_message, created_at, updated_at)
        VALUES (?, ?, ?, ?, NULL, ?, ?)
        "#,
        job_id,
        video_id,
        user_id,
        status.as_str(),
        at,
        at,
    )
    .execute(&mut *conn)
    .await?;

    sqlx::query!(
        r#"
        INSERT INTO upload_job_events (job_id, status, detail, at)
        VALUES (?, ?, ?, ?)
        "#,
        job_id,
        status.as_str(),
        detail,
        at,
    )
    .execute(&mut *conn)
    .await?;

    Ok(job_id)
}

/// Loads a job by its id **or** by the id of the video it belongs to.
///
/// The `{id}` route parameter of `/api/uploads/{id}/…` accepts both forms: the
/// frontend only ever sees the video id (returned by `POST /api/videos/upload/complete`),
/// while worker/ops tooling may use the job id.
pub async fn find_job(pool: &SqlitePool, id: &str) -> Result<Option<UploadJobRow>, sqlx::Error> {
    sqlx::query_as!(
        UploadJobRow,
        r#"
        SELECT id AS "id!", video_id, user_id, status, error_message, created_at, updated_at
        FROM upload_jobs
        WHERE id = ? OR video_id = ?
        ORDER BY created_at DESC
        LIMIT 1
        "#,
        id,
        id,
    )
    .fetch_optional(pool)
    .await
}

/// Loads the full event history of a job in ascending order (SSE catch-up).
pub async fn fetch_events(
    pool: &SqlitePool,
    job_id: &str,
) -> Result<Vec<JobEventRow>, sqlx::Error> {
    sqlx::query_as!(
        JobEventRow,
        r#"
        SELECT status, detail, at
        FROM upload_job_events
        WHERE job_id = ?
        ORDER BY at ASC, rowid ASC
        "#,
        job_id,
    )
    .fetch_all(pool)
    .await
}

/// Applies one transition atomically over `videos`, `upload_jobs` and `upload_job_events`.
///
/// Returns `Ok(None)` when the optional video-status guard no longer matches
/// (e.g. the worker fails a video that was already rejected in the same run) or
/// when the video no longer exists; nothing is written in that case.
pub async fn apply_transition(
    pool: &SqlitePool,
    video_id: Uuid,
    spec: TransitionSpec,
) -> Result<Option<TransitionOutcome>, sqlx::Error> {
    let mut tx = crate::core::db::begin_write(pool).await?;
    let outcome = apply_transition_conn(&mut tx, video_id, spec).await?;
    tx.commit().await?;
    Ok(outcome)
}

/// Same as [`apply_transition`] but inside a caller-provided connection/transaction.
pub async fn apply_transition_conn(
    conn: &mut SqliteConnection,
    video_id: Uuid,
    spec: TransitionSpec,
) -> Result<Option<TransitionOutcome>, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();
    let video_id_str = video_id.to_string();

    // 1. Transition the video row (with optional guard) in one statement.
    let updated = sqlx::query!(
        r#"
        UPDATE videos
        SET status = ?, error_message = ?, updated_at = ?
        WHERE id = ? AND (? IS NULL OR status = ?)
        "#,
        spec.job_status.video_status_str(),
        spec.error_message,
        now,
        video_id_str,
        spec.only_if_video_status,
        spec.only_if_video_status,
    )
    .execute(&mut *conn)
    .await?;

    if updated.rows_affected() == 0 {
        return Ok(None);
    }

    // 2. Ensure the job row exists (legacy videos) and transition it.
    let existing = sqlx::query!(
        r#"
        SELECT id AS "id!", user_id FROM upload_jobs WHERE video_id = ?
        "#,
        video_id_str,
    )
    .fetch_optional(&mut *conn)
    .await?;

    // Legacy videos get their job row pulled in line; `insert_job_conn` already
    // writes the matching event row, so the generic event append below is skipped.
    let created_now = existing.is_none();

    let (job_id, user_id) = match existing {
        Some(row) => {
            sqlx::query!(
                r#"
                UPDATE upload_jobs
                SET status = ?, error_message = ?, updated_at = ?
                WHERE id = ?
                "#,
                spec.job_status.as_str(),
                spec.error_message,
                now,
                row.id,
            )
            .execute(&mut *conn)
            .await?;
            (row.id, row.user_id)
        }
        None => {
            let creator_id = sqlx::query_scalar!(
                r#"
                SELECT creator_id FROM videos WHERE id = ?
                "#,
                video_id_str,
            )
            .fetch_one(&mut *conn)
            .await?;

            let job_id = insert_job_conn(
                conn,
                &video_id_str,
                &creator_id,
                spec.job_status,
                spec.detail.as_deref(),
                now,
            )
            .await?;

            // Legacy videos get their job row created by `insert_job_conn`,
            // which leaves `error_message` NULL; terminal transitions must
            // still expose their reason through the status endpoint.
            if let Some(error_message) = spec.error_message.as_deref() {
                sqlx::query!(
                    r#"
                    UPDATE upload_jobs SET error_message = ? WHERE id = ?
                    "#,
                    error_message,
                    job_id,
                )
                .execute(&mut *conn)
                .await?;
            }

            (job_id, creator_id)
        }
    };

    // 3. Append the transition event (skipped when the job row was just created).
    if !created_now {
        sqlx::query!(
            r#"
            INSERT INTO upload_job_events (job_id, status, detail, at)
            VALUES (?, ?, ?, ?)
            "#,
            job_id,
            spec.job_status.as_str(),
            spec.detail,
            now,
        )
        .execute(&mut *conn)
        .await?;
    }

    Ok(Some(TransitionOutcome {
        job_id,
        user_id,
        video_id: video_id_str,
        status: spec.job_status,
        detail: spec.detail,
    }))
}

/// Applies the `ready` transition including the processed asset metadata.
pub async fn apply_ready_transition(
    pool: &SqlitePool,
    video_id: Uuid,
    hls_playlist_url: &str,
    thumbnail_url: Option<&str>,
    duration_seconds: i64,
) -> Result<Option<TransitionOutcome>, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();
    let video_id_str = video_id.to_string();

    let mut tx = crate::core::db::begin_write(pool).await?;

    let updated = sqlx::query!(
        r#"
        UPDATE videos
        SET status = 'ready',
            hls_playlist_url = ?,
            thumbnail_url = ?,
            duration_seconds = ?,
            error_message = NULL,
            updated_at = ?
        WHERE id = ?
        "#,
        hls_playlist_url,
        thumbnail_url,
        duration_seconds,
        now,
        video_id_str,
    )
    .execute(&mut *tx)
    .await?;

    if updated.rows_affected() == 0 {
        return Ok(None);
    }

    let job = sqlx::query!(
        r#"
        SELECT id AS "id!", user_id FROM upload_jobs WHERE video_id = ?
        "#,
        video_id_str,
    )
    .fetch_optional(&mut *tx)
    .await?;

    let Some(job) = job else {
        tx.rollback().await?;
        warn!(
            video_id = %video_id,
            "Ready transition found no upload job; rolling back to keep both tables consistent"
        );
        return Ok(None);
    };

    sqlx::query!(
        r#"
        UPDATE upload_jobs
        SET status = 'ready', error_message = NULL, updated_at = ?
        WHERE id = ?
        "#,
        now,
        job.id,
    )
    .execute(&mut *tx)
    .await?;

    sqlx::query!(
        r#"
        INSERT INTO upload_job_events (job_id, status, detail, at)
        VALUES (?, 'ready', NULL, ?)
        "#,
        job.id,
        now,
    )
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok(Some(TransitionOutcome {
        job_id: job.id,
        user_id: job.user_id,
        video_id: video_id_str,
        status: UploadJobStatus::Ready,
        detail: None,
    }))
}

/// Publishes a transition outcome on the process-wide event bus.
///
/// A send error only means "no SSE subscriber connected" and is deliberately
/// logged on debug level instead of being swallowed silently.
pub fn publish(state: &AppState, outcome: &TransitionOutcome) {
    let event = UploadJobEvent {
        job_id: outcome.job_id.clone(),
        user_id: outcome.user_id.clone(),
        status: outcome.status.as_str().to_string(),
        detail: outcome.detail.clone(),
    };

    if state.job_events.send(event).is_err() {
        debug!(
            job_id = %outcome.job_id,
            status = %outcome.status.as_str(),
            "No SSE subscribers for upload job event"
        );
    }
}

/// Convenience wrapper: applies the transition and publishes it on success.
pub async fn transition_and_publish(
    state: &AppState,
    video_id: Uuid,
    spec: TransitionSpec,
) -> Result<Option<TransitionOutcome>, sqlx::Error> {
    let outcome = apply_transition(&state.db, video_id, spec).await?;
    if let Some(outcome) = &outcome {
        publish(state, outcome);
    }
    Ok(outcome)
}

/// Recovery helper: creates missing job rows for legacy `pending`/`processing` videos.
///
/// Returns the number of reconciled videos. Status mapping follows the contract:
/// `videos.status = 'pending' → upload_jobs.status = 'queued'`,
/// `videos.status = 'processing' → upload_jobs.status = 'processing'`.
pub async fn reconcile_missing_jobs(pool: &SqlitePool) -> Result<u64, sqlx::Error> {
    let mut tx = crate::core::db::begin_write(pool).await?;

    let rows = sqlx::query!(
        r#"
        SELECT v.id AS video_id, v.creator_id AS creator_id, v.status AS status
        FROM videos v
        LEFT JOIN upload_jobs j ON j.video_id = v.id
        WHERE v.status IN ('pending', 'processing') AND j.id IS NULL
        "#,
    )
    .fetch_all(&mut *tx)
    .await?;

    let now = chrono::Utc::now().timestamp();
    let mut reconciled = 0u64;

    for row in rows {
        let status = if row.status == "processing" {
            UploadJobStatus::Processing
        } else {
            UploadJobStatus::Queued
        };
        insert_job_conn(
            &mut tx,
            &row.video_id,
            &row.creator_id,
            status,
            Some("reconciled on startup"),
            now,
        )
        .await?;
        reconciled += 1;
    }

    tx.commit().await?;
    Ok(reconciled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::upload::test_support::{seed_user, seed_video};

    async fn job_row(pool: &SqlitePool, video_id: &str) -> (String, Option<String>) {
        let row = sqlx::query!(
            r#"
            SELECT status AS "status!", error_message
            FROM upload_jobs
            WHERE video_id = ?
            "#,
            video_id,
        )
        .fetch_one(pool)
        .await
        .expect("job row missing");
        (row.status, row.error_message)
    }

    async fn event_statuses(pool: &SqlitePool, video_id: &str) -> Vec<String> {
        sqlx::query_scalar!(
            r#"
            SELECT e.status AS "status!"
            FROM upload_job_events e
            JOIN upload_jobs j ON j.id = e.job_id
            WHERE j.video_id = ?
            ORDER BY e.at ASC, e.rowid ASC
            "#,
            video_id,
        )
        .fetch_all(pool)
        .await
        .expect("failed to load job events")
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_transitions_write_video_job_and_events(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "pending").await;

        // Legacy video without job row: the first transition pulls the job in.
        let outcome = apply_transition(
            &pool,
            video,
            TransitionSpec::new(UploadJobStatus::Processing),
        )
        .await
        .unwrap()
        .expect("transition applied");
        assert_eq!(outcome.status, UploadJobStatus::Processing);
        assert_eq!(outcome.user_id, user.to_string());

        let (job_status, error) = job_row(&pool, &video.to_string()).await;
        assert_eq!(job_status, "processing");
        assert!(error.is_none());

        let video_status = sqlx::query_scalar!(
            r#"SELECT status AS "status!" FROM videos WHERE id = ?"#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(video_status, "processing");

        // Ready transition carries the processed asset metadata.
        let ready = apply_ready_transition(
            &pool,
            video,
            "http://media/videos/x/master.m3u8",
            Some("http://media/videos/x/thumb.jpg"),
            42,
        )
        .await
        .unwrap()
        .expect("ready transition applied");
        assert_eq!(ready.status, UploadJobStatus::Ready);

        let (job_status, error) = job_row(&pool, &video.to_string()).await;
        assert_eq!(job_status, "ready");
        assert!(error.is_none());

        let video_row = sqlx::query!(
            r#"
            SELECT status AS "status!", hls_playlist_url, thumbnail_url, duration_seconds AS "duration_seconds!"
            FROM videos WHERE id = ?
            "#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(video_row.status, "ready");
        assert_eq!(video_row.duration_seconds, 42);
        assert!(video_row.hls_playlist_url.is_some());
        assert!(video_row.thumbnail_url.is_some());

        // Events: processing (from legacy insert) + ready, in chronological order.
        assert_eq!(
            event_statuses(&pool, &video.to_string()).await,
            vec!["processing", "ready"]
        );
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_transition_guard_skips_when_video_status_moved_on(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "rejected").await;

        let mut spec = TransitionSpec::new(UploadJobStatus::Failed);
        spec.only_if_video_status = Some("processing");
        spec.error_message = Some("late failure".to_string());

        let outcome = apply_transition(&pool, video, spec).await.unwrap();
        assert!(outcome.is_none(), "guarded transition must not apply");

        // Nothing was written: no job row, no events, video untouched.
        let jobs = sqlx::query_scalar!(r#"SELECT COUNT(*) AS "count!" FROM upload_jobs"#)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(jobs, 0);
        let status = sqlx::query_scalar!(
            r#"SELECT status AS "status!" FROM videos WHERE id = ?"#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(status, "rejected");
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_reconcile_missing_jobs_backfills_legacy_videos(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let pending = Uuid::new_v4();
        let processing = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, pending, user, "pending").await;
        seed_video(&pool, processing, user, "processing").await;

        let reconciled = reconcile_missing_jobs(&pool).await.unwrap();
        assert_eq!(reconciled, 2);

        // Mapping pending ≡ queued, processing ≡ processing.
        assert_eq!(
            event_statuses(&pool, &pending.to_string()).await,
            vec!["queued"]
        );
        assert_eq!(
            event_statuses(&pool, &processing.to_string()).await,
            vec!["processing"]
        );

        let (status, _) = job_row(&pool, &pending.to_string()).await;
        assert_eq!(status, "queued");

        // Idempotent: a second run finds nothing left to reconcile.
        assert_eq!(reconcile_missing_jobs(&pool).await.unwrap(), 0);
    }
}

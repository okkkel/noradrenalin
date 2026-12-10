//! Terminal-failure cleanup for uploads (P0 fix).
//!
//! A video that failed terminally — moderation rejection, portrait-policy
//! rejection, ffprobe/transcode error or any other pipeline error — must leave
//! **no trace** behind: no `videos` row (it would render as a ghost card with
//! an empty stream) and no stored files (raw upload, partial HLS segments,
//! thumbnails). The uploader still needs to see *why* the upload failed, so
//! [`purge_video`] deliberately keeps the `upload_jobs` row and its
//! `upload_job_events` history: those tables no longer cascade on video
//! deletion (migration `20261017120000_upload_failure_cleanup`).
//!
//! Everything here is idempotent: purging an already purged (or never existing)
//! video is a no-op, so the pipeline failure path, the worker and the startup
//! sweep can all call it without coordination.

use tracing::{debug, info, warn};
use uuid::Uuid;

use crate::core::config::AppState;

/// Outcome of a single [`purge_video`] call.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PurgeReport {
    /// Whether a `videos` row was actually deleted.
    pub video_removed: bool,
    /// Number of storage objects the R2 client removed (best effort).
    pub files_deleted: u64,
}

/// Deletes a terminally failed video completely: database row (with all
/// cascading dependent rows) and every stored file.
///
/// Order of operations: the `videos` row is deleted first — the "no ghost
/// entry" invariant is stronger than "no orphaned file" — then the raw upload
/// (`videos.raw_file_key`), the whole HLS artifact prefix `videos/{id}/` and a
/// legacy custom-thumbnail object (when stored in our own storage and not
/// referenced by another video) are removed best effort. File failures are
/// logged on warn level and do not make the purge fail.
pub async fn purge_video(state: &AppState, video_id: Uuid) -> Result<PurgeReport, sqlx::Error> {
    let video_id_string = video_id.to_string();

    let row = sqlx::query!(
        r#"
        SELECT raw_file_key, thumbnail_url
        FROM videos
        WHERE id = ?
        "#,
        video_id_string,
    )
    .fetch_optional(&state.db)
    .await?;

    let Some(row) = row else {
        debug!(video_id = %video_id, "Purge skipped; no video row exists");
        return Ok(PurgeReport::default());
    };

    // Legacy custom thumbnails are stored as a raw key or a public URL; resolve
    // it to a storage key *before* the row is gone. Generated thumbnails live
    // under the deleted prefix and need no separate handling.
    let custom_thumbnail_key = resolve_storage_key(state, row.thumbnail_url.as_deref())
        .filter(|key| key != &format!("videos/{video_id}/thumbnail.jpg"));

    // The FK cascades remove stats, tags, likes/dislikes, shares, comments,
    // saved entries and telemetry rows; `upload_jobs`/`upload_job_events`
    // survive on purpose (failure status stays readable).
    let deleted = sqlx::query!(
        r#"
        DELETE FROM videos WHERE id = ?
        "#,
        video_id_string,
    )
    .execute(&state.db)
    .await?;

    let video_removed = deleted.rows_affected() > 0;

    let mut report = PurgeReport {
        video_removed,
        files_deleted: 0,
    };

    if !video_removed {
        // The row vanished between SELECT and DELETE (concurrent purge);
        // another caller owns the file cleanup.
        return Ok(report);
    }

    if let Err(err) = state.r2_client.delete_file(&row.raw_file_key).await {
        warn!(
            video_id = %video_id,
            key = %row.raw_file_key,
            error = %err,
            "Failed to delete raw upload file during purge"
        );
    } else {
        report.files_deleted += 1;
    }

    // The failed upload no longer occupies storage, so its session must stop
    // consuming the quota. Without this, every rejected/failed video would
    // permanently shrink the usable storage.
    match crate::features::upload::session_repository::mark_purged(&state.db, &row.raw_file_key)
        .await
    {
        Ok(0) => {
            debug!(video_id = %video_id, "No tracked upload session to release during purge")
        }
        Ok(_) => {
            debug!(video_id = %video_id, "Released upload session quota during purge")
        }
        Err(err) => warn!(
            video_id = %video_id,
            key = %row.raw_file_key,
            error = %err,
            "Failed to release upload session quota during purge"
        ),
    }

    let hls_prefix = format!("videos/{video_id}");
    match state.r2_client.delete_prefix(&hls_prefix).await {
        Ok(deleted) => report.files_deleted += deleted,
        Err(err) => warn!(
            video_id = %video_id,
            prefix = %hls_prefix,
            error = %err,
            "Failed to delete HLS artifact prefix during purge"
        ),
    }

    if let Some(thumbnail_key) = custom_thumbnail_key {
        // Never delete an object other videos still reference (a custom
        // thumbnail key could theoretically be shared). On a lookup error the
        // object is kept — an orphaned file is harmless, a wrong delete is not.
        let referenced_elsewhere = match sqlx::query_scalar!(
            r#"
            SELECT EXISTS(
                SELECT 1 FROM videos
                WHERE thumbnail_url = ? OR thumbnail_url = ?
            ) AS "referenced!: bool"
            "#,
            thumbnail_key,
            state.r2_client.public_url(&thumbnail_key),
        )
        .fetch_one(&state.db)
        .await
        {
            Ok(referenced) => referenced,
            Err(err) => {
                warn!(
                    video_id = %video_id,
                    key = %thumbnail_key,
                    error = %err,
                    "Could not check custom-thumbnail references; keeping the object"
                );
                true
            }
        };

        if referenced_elsewhere {
            debug!(
                video_id = %video_id,
                key = %thumbnail_key,
                "Custom thumbnail is still referenced by another video; keeping it"
            );
        } else if let Err(err) = state.r2_client.delete_file(&thumbnail_key).await {
            warn!(
                video_id = %video_id,
                key = %thumbnail_key,
                error = %err,
                "Failed to delete custom thumbnail during purge"
            );
        } else {
            report.files_deleted += 1;
        }
    }

    info!(
        video_id = %video_id,
        files_deleted = report.files_deleted,
        "Purged terminally failed video (row + stored files)"
    );

    Ok(report)
}

/// One-time startup sweep: purges every video that is already in a terminal
/// failure state (`rejected`/`failed`) — historic ghosts that predate the
/// cleanup fix. Idempotent: a second run finds nothing and returns `0`.
pub async fn purge_terminal_failures(state: &AppState) -> Result<u64, sqlx::Error> {
    let rows = sqlx::query_scalar!(
        r#"
        SELECT id AS "id!" FROM videos WHERE status IN ('rejected', 'failed')
        "#,
    )
    .fetch_all(&state.db)
    .await?;

    let mut purged = 0u64;
    for id in rows {
        let Ok(video_id) = Uuid::parse_str(&id) else {
            warn!(video_id = %id, "Skipping terminal-failure purge for unparsable id");
            continue;
        };
        match purge_video(state, video_id).await {
            Ok(report) if report.video_removed => purged += 1,
            Ok(_) => {}
            Err(err) => warn!(
                video_id = %video_id,
                error = %err,
                "Failed to purge terminally failed video on startup"
            ),
        }
    }

    Ok(purged)
}

/// Resolves a stored thumbnail value to a storage key of the active mode.
///
/// Accepted forms: a raw object key (`videos/custom/thumb.jpg`), a local media
/// URL of the active base (`{LOCAL_MEDIA_BASE_URL}/videos/...`) or a public R2
/// URL of the active prefix. Anything else (external CDN links) returns `None`.
fn resolve_storage_key(state: &AppState, value: Option<&str>) -> Option<String> {
    let value = value?.trim();
    if value.is_empty() {
        return None;
    }

    let key = if value.starts_with("http://") || value.starts_with("https://") {
        let base = if state.r2_client.is_remote() {
            // Remote public prefix is private; rebuild it from public_url by
            // stripping the known segment is not possible, so only the local
            // base is meaningful here. Remote callers keep their custom
            // thumbnail objects untouched (safer than deleting the wrong key).
            return None;
        } else {
            state.r2_client.local_media_base_url()
        };
        value
            .strip_prefix(base)?
            .trim_start_matches('/')
            .to_string()
    } else if value.starts_with('/') {
        return None;
    } else {
        value.to_string()
    };

    // Never allow traversal or empty keys into the storage root.
    if key.is_empty() || key.contains("..") {
        return None;
    }
    Some(key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::upload::test_support::{seed_user, seed_video, test_state};
    use sqlx::SqlitePool;

    /// Writes the artifacts of a processed video into the test storage dir.
    async fn write_video_files(state: &AppState, video_id: &str, raw_key: &str) {
        let hls_dir = state.config.storage_dir.join("videos").join(video_id);
        tokio::fs::create_dir_all(&hls_dir).await.unwrap();
        tokio::fs::write(hls_dir.join("playlist.m3u8"), b"#EXTM3U")
            .await
            .unwrap();
        tokio::fs::write(hls_dir.join("thumbnail.jpg"), b"jpeg")
            .await
            .unwrap();
        let raw_path = state.config.storage_dir.join(raw_key);
        tokio::fs::create_dir_all(raw_path.parent().unwrap())
            .await
            .unwrap();
        tokio::fs::write(&raw_path, b"raw-video").await.unwrap();
    }

    async fn seed_job_with_event(pool: &SqlitePool, video_id: &str, user_id: &str) {
        sqlx::query!(
            r#"
            INSERT INTO upload_jobs (id, video_id, user_id, status, error_message, created_at, updated_at)
            VALUES (?, ?, ?, 'failed', 'transcode exploded', 0, 0)
            "#,
            Uuid::new_v4().to_string(),
            video_id,
            user_id,
        )
        .execute(pool)
        .await
        .unwrap();
        sqlx::query!(
            r#"
            INSERT INTO upload_job_events (job_id, status, detail, at)
            SELECT id, 'failed', 'transcode exploded', 0 FROM upload_jobs WHERE video_id = ?
            "#,
            video_id,
        )
        .execute(pool)
        .await
        .unwrap();
    }

    /// The purge removes the row and all files but keeps the job + event
    /// history that carries the failure reason.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_purge_removes_row_and_files_but_keeps_job_history(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "failed").await;
        seed_job_with_event(&pool, &video.to_string(), &user.to_string()).await;

        let state = test_state(pool.clone()).await;
        let raw_key = format!("raw/{video}.mp4");
        write_video_files(&state, &video.to_string(), &raw_key).await;

        // Dependent rows that must cascade away with the video.
        sqlx::query!(
            r#"INSERT INTO video_stats (video_id, view_count, like_count, updated_at) VALUES (?, 1, 1, 0)"#,
            video.to_string(),
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query!(
            r#"INSERT INTO video_tags (video_id, tag) VALUES (?, 'ghost')"#,
            video.to_string(),
        )
        .execute(&pool)
        .await
        .unwrap();

        let report = purge_video(&state, video).await.unwrap();
        assert!(report.video_removed);
        assert!(report.files_deleted >= 2, "raw file + HLS prefix");

        let video_rows: i64 = sqlx::query_scalar!(
            "SELECT COUNT(*) AS \"count!\" FROM videos WHERE id = ?",
            video.to_string()
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(video_rows, 0, "video row must be gone");

        let orphan_stats: i64 = sqlx::query_scalar!(
            r#"SELECT COUNT(*) AS "count!" FROM video_stats WHERE video_id = ?"#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(orphan_stats, 0, "video_stats row must cascade");
        let orphan_tags: i64 = sqlx::query_scalar!(
            r#"SELECT COUNT(*) AS "count!" FROM video_tags WHERE video_id = ?"#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(orphan_tags, 0, "video_tags row must cascade");

        // The job row + event history survive so the uploader keeps the reason.
        let job = sqlx::query!(
            r#"SELECT status, error_message FROM upload_jobs WHERE video_id = ?"#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(job.status, "failed");
        assert_eq!(job.error_message.as_deref(), Some("transcode exploded"));
        let events: i64 = sqlx::query_scalar!(
            r#"
            SELECT COUNT(*) AS "count!"
            FROM upload_job_events e
            JOIN upload_jobs j ON j.id = e.job_id
            WHERE j.video_id = ?
            "#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(events, 1, "event history must survive the video deletion");

        // Files are gone.
        assert!(!state.config.storage_dir.join(&raw_key).exists());
        assert!(
            !state
                .config
                .storage_dir
                .join("videos")
                .join(video.to_string())
                .exists()
        );
    }

    /// A second purge (and a purge of a never existing id) is a quiet no-op.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_purge_is_idempotent(pool: SqlitePool) {
        let state = test_state(pool.clone()).await;

        let report = purge_video(&state, Uuid::new_v4()).await.unwrap();
        assert_eq!(report, PurgeReport::default());

        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "rejected").await;
        let raw_key = format!("raw/{video}.mp4");
        write_video_files(&state, &video.to_string(), &raw_key).await;

        assert!(purge_video(&state, video).await.unwrap().video_removed);
        assert!(!purge_video(&state, video).await.unwrap().video_removed);
    }

    /// The startup sweep removes legacy terminal rows and is idempotent.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_purge_terminal_failures_sweeps_legacy_rows(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let rejected = Uuid::new_v4();
        let failed = Uuid::new_v4();
        let ready = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, rejected, user, "rejected").await;
        seed_video(&pool, failed, user, "failed").await;
        seed_video(&pool, ready, user, "ready").await;

        let state = test_state(pool.clone()).await;
        assert_eq!(purge_terminal_failures(&state).await.unwrap(), 2);
        assert_eq!(
            purge_terminal_failures(&state).await.unwrap(),
            0,
            "second sweep must find nothing"
        );

        let remaining = sqlx::query_scalar!(r#"SELECT COUNT(*) AS "count!" FROM videos"#,)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(remaining, 1, "the ready video stays untouched");
    }
}

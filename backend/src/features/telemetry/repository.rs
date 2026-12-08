use sqlx::SqlitePool;
use tracing::{debug, info, instrument, warn};
use uuid::Uuid;

use crate::features::telemetry::types::{TelemetryEvent, TelemetryEventType};

/// Epsilon values applied to `user_interests` weights. Fixed in V1 on purpose
/// (see the wave-1 brief); they can be tuned without schema changes.
const INTEREST_DELTA_LIKE: f64 = 0.05;
const INTEREST_DELTA_SKIP: f64 = -0.02;
const INTEREST_DELTA_WATCH_COMPLETE: f64 = 0.03;

/// Minimum watch fraction (of the video duration) for a `watch_time` event to
/// count as "completion" and raise the interest weight.
const WATCH_COMPLETION_THRESHOLD: f64 = 0.8;

/// Interest weights are clamped to this symmetric range to keep the feed score
/// bounded no matter how many events a user produces.
const INTEREST_WEIGHT_MIN: f64 = -1.0;
const INTEREST_WEIGHT_MAX: f64 = 1.0;

/// Persists a batch of telemetry events. Skips events whose video_id is unknown
/// (FK would fail) or whose user_id is missing.
///
/// Counter side-effects were removed in wave 1 (F6-3): `video_stats` is the
/// single source of truth for view/like counters and is maintained by the
/// interactions feature. Telemetry only feeds `user_interests` below.
#[instrument(skip(pool, events), fields(event_count = events.len()))]
pub async fn insert_batch(
    pool: &SqlitePool,
    events: &[TelemetryEvent],
) -> Result<usize, sqlx::Error> {
    debug!("Telemetry repository: Processing telemetry batch");

    let mut accepted = 0usize;
    let mut skipped_missing_user = 0usize;
    let mut skipped_missing_video = 0usize;

    for event in events {
        // user_id is always filled in by the handler from the JWT.
        // If somehow it's still None, skip the event rather than using a fake ID.
        let Some(ref user_id) = event.user_id else {
            warn!(
                video_id = %event.video_id,
                event_type = %event.event_type,
                "Telemetry event missing user_id – skipping"
            );
            skipped_missing_user += 1;
            continue;
        };

        let id = Uuid::new_v4().to_string();
        let event_type = event.event_type.as_str();
        let watch_time_ms = event.watch_time_ms.unwrap_or(0);

        let mut tx = crate::core::db::begin_write(pool).await?;

        let result: sqlx::sqlite::SqliteQueryResult = sqlx::query!(
            r#"
            INSERT INTO telemetry_events (id, user_id, video_id, event_type, watch_time_ms)
            SELECT ?, ?, ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM videos WHERE id = ?)
              AND EXISTS (SELECT 1 FROM users WHERE id = ?)
            "#,
            id,
            user_id,
            event.video_id,
            event_type,
            watch_time_ms,
            event.video_id,
            user_id
        )
        .execute(&mut *tx)
        .await?;

        if result.rows_affected() > 0 {
            tx.commit().await?;
            accepted += 1;

            // Fire-and-forget: interest weights are derived data. A failure here
            // must never fail the batch or roll back the persisted event.
            apply_interest_delta(
                pool,
                user_id,
                &event.video_id,
                &event.event_type,
                watch_time_ms,
            )
            .await;
        } else {
            // Video or user doesn't exist, rollback.
            debug!(video_id = %event.video_id, user_id = %user_id, "Telemetry repository: Video or user not found, skipping");
            skipped_missing_video += 1;
            tx.rollback().await?;
        }
    }

    info!(
        accepted = %accepted,
        skipped_missing_user = %skipped_missing_user,
        skipped_missing_video = %skipped_missing_video,
        "Telemetry repository: Batch processing complete"
    );

    Ok(accepted)
}

/// Applies the event-dependent epsilon to the `user_interests` weights of all
/// tags of the watched video. `view`/`unlike` are intentionally no-ops:
/// un-liking does not revoke the taste signal (documented in the brief).
///
/// Errors are logged only — callers treat this as fire-and-forget.
async fn apply_interest_delta(
    pool: &SqlitePool,
    user_id: &str,
    video_id: &str,
    event_type: &TelemetryEventType,
    watch_time_ms: i64,
) {
    let delta = match event_type {
        TelemetryEventType::Like => INTEREST_DELTA_LIKE,
        TelemetryEventType::Skip => INTEREST_DELTA_SKIP,
        TelemetryEventType::WatchTime => {
            match watch_completion_ratio(pool, video_id, watch_time_ms).await {
                Some(ratio) if ratio >= WATCH_COMPLETION_THRESHOLD => INTEREST_DELTA_WATCH_COMPLETE,
                _ => return,
            }
        }
        TelemetryEventType::View | TelemetryEventType::Unlike => return,
    };

    let result = sqlx::query!(
        r#"
        INSERT INTO user_interests (user_id, tag, weight, updated_at)
        SELECT ?, vt.tag, ?, CAST(strftime('%s','now') AS INTEGER)
        FROM video_tags vt
        WHERE vt.video_id = ?
        ON CONFLICT(user_id, tag) DO UPDATE SET
          weight = MAX(?, MIN(?, user_interests.weight + excluded.weight)),
          updated_at = excluded.updated_at
        "#,
        user_id,
        delta,
        video_id,
        INTEREST_WEIGHT_MIN,
        INTEREST_WEIGHT_MAX
    )
    .execute(pool)
    .await;

    match result {
        Ok(res) => debug!(
            user_id = %user_id,
            video_id = %video_id,
            delta = %delta,
            tags = %res.rows_affected(),
            "Telemetry repository: user interests updated"
        ),
        Err(err) => warn!(
            user_id = %user_id,
            video_id = %video_id,
            "Telemetry repository: user interest update failed ({err}) – ignored"
        ),
    }
}

/// Removes telemetry events older than `older_than_days` days.
///
/// Returns the number of deleted rows.
#[instrument(skip(pool))]
pub async fn prune_old_telemetry(
    pool: &SqlitePool,
    older_than_days: i64,
) -> Result<u64, sqlx::Error> {
    let modifier = format!("-{} days", older_than_days);
    let result = sqlx::query(
        r#"
        DELETE FROM telemetry_events
        WHERE created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)
        "#,
    )
    .bind(modifier)
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

/// Returns `watch_time_ms / (duration_seconds * 1000)` for a video, or `None`
/// when the video is gone or has no known duration.
async fn watch_completion_ratio(
    pool: &SqlitePool,
    video_id: &str,
    watch_time_ms: i64,
) -> Option<f64> {
    let duration_seconds =
        match sqlx::query_scalar!("SELECT duration_seconds FROM videos WHERE id = ?", video_id)
            .fetch_optional(pool)
            .await
        {
            Ok(Some(duration_seconds)) => duration_seconds,
            Ok(None) => return None,
            Err(err) => {
                warn!(video_id = %video_id, "Telemetry repository: duration lookup failed ({err})");
                return None;
            }
        };

    if duration_seconds <= 0 {
        return None;
    }

    Some(watch_time_ms as f64 / (duration_seconds as f64 * 1000.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Inserts a minimal user row (all NOT NULL columns provided).
    async fn seed_user(pool: &SqlitePool, id: &str) {
        sqlx::query!(
            r#"
            INSERT INTO users (id, google_id, email, name)
            VALUES (?, ?, ?, ?)
            "#,
            id,
            format!("google-{id}"),
            format!("{id}@example.com"),
            format!("User {id}")
        )
        .execute(pool)
        .await
        .expect("seed user");
    }

    /// Inserts a minimal video row with the given duration.
    async fn seed_video(pool: &SqlitePool, id: &str, creator_id: &str, duration_seconds: i64) {
        sqlx::query!(
            r#"
            INSERT INTO videos (id, creator_id, title, hashtags, raw_file_key, status, created_at, updated_at, duration_seconds)
            VALUES (?, ?, ?, '[]', ?, 'ready', CAST(strftime('%s','now') AS INTEGER), CAST(strftime('%s','now') AS INTEGER), ?)
            "#,
            id,
            creator_id,
            format!("Video {id}"),
            format!("raw/{id}.mp4"),
            duration_seconds
        )
        .execute(pool)
        .await
        .expect("seed video");
    }

    async fn seed_tag(pool: &SqlitePool, video_id: &str, tag: &str) {
        sqlx::query!(
            "INSERT INTO video_tags (video_id, tag) VALUES (?, ?)",
            video_id,
            tag
        )
        .execute(pool)
        .await
        .expect("seed tag");
    }

    fn event(
        user_id: &str,
        video_id: &str,
        event_type: TelemetryEventType,
        ms: Option<i64>,
    ) -> TelemetryEvent {
        TelemetryEvent {
            user_id: Some(user_id.to_string()),
            video_id: video_id.to_string(),
            event_type,
            watch_time_ms: ms,
        }
    }

    async fn interest_weight(pool: &SqlitePool, user_id: &str, tag: &str) -> Option<f64> {
        sqlx::query_scalar!(
            "SELECT weight FROM user_interests WHERE user_id = ? AND tag = ?",
            user_id,
            tag
        )
        .fetch_optional(pool)
        .await
        .expect("read interest weight")
    }

    #[sqlx::test]
    async fn test_view_event_no_longer_touches_video_counters(pool: SqlitePool) {
        seed_user(&pool, "u1").await;
        seed_video(&pool, "v1", "u1", 10).await;

        let accepted = insert_batch(&pool, &[event("u1", "v1", TelemetryEventType::View, None)])
            .await
            .expect("insert batch");
        assert_eq!(accepted, 1);

        // The denormalised counters on `videos` must stay untouched (F6-3).
        let views_count = sqlx::query_scalar!("SELECT views_count FROM videos WHERE id = 'v1'")
            .fetch_one(&pool)
            .await
            .expect("read views_count");
        assert_eq!(views_count, 0);

        let events = sqlx::query_scalar!(
            "SELECT COUNT(*) FROM telemetry_events WHERE video_id = 'v1' AND event_type = 'view'"
        )
        .fetch_one(&pool)
        .await
        .expect("count events");
        assert_eq!(events, 1);
    }

    #[sqlx::test]
    async fn test_like_raises_interest_for_every_tag(pool: SqlitePool) {
        seed_user(&pool, "u1").await;
        seed_video(&pool, "v1", "u1", 10).await;
        seed_tag(&pool, "v1", "skate").await;
        seed_tag(&pool, "v1", "berlin").await;

        insert_batch(&pool, &[event("u1", "v1", TelemetryEventType::Like, None)])
            .await
            .expect("insert batch");

        let skate = interest_weight(&pool, "u1", "skate")
            .await
            .expect("skate weight");
        let berlin = interest_weight(&pool, "u1", "berlin")
            .await
            .expect("berlin weight");
        assert!((skate - INTEREST_DELTA_LIKE).abs() < 1e-9);
        assert!((berlin - INTEREST_DELTA_LIKE).abs() < 1e-9);

        // A second like accumulates.
        insert_batch(&pool, &[event("u1", "v1", TelemetryEventType::Like, None)])
            .await
            .expect("insert batch");
        let skate = interest_weight(&pool, "u1", "skate")
            .await
            .expect("skate weight");
        assert!((skate - 2.0 * INTEREST_DELTA_LIKE).abs() < 1e-9);
    }

    #[sqlx::test]
    async fn test_skip_lowers_interest(pool: SqlitePool) {
        seed_user(&pool, "u1").await;
        seed_video(&pool, "v1", "u1", 10).await;
        seed_tag(&pool, "v1", "cooking").await;

        insert_batch(&pool, &[event("u1", "v1", TelemetryEventType::Skip, None)])
            .await
            .expect("insert batch");

        let weight = interest_weight(&pool, "u1", "cooking")
            .await
            .expect("weight");
        assert!((weight - INTEREST_DELTA_SKIP).abs() < 1e-9);
    }

    #[sqlx::test]
    async fn test_watch_time_threshold_gates_interest(pool: SqlitePool) {
        seed_user(&pool, "u1").await;
        seed_video(&pool, "v1", "u1", 10).await; // duration: 10_000 ms
        seed_tag(&pool, "v1", "music").await;

        // 79% completion: below the 80% threshold, no interest change.
        insert_batch(
            &pool,
            &[event("u1", "v1", TelemetryEventType::WatchTime, Some(7900))],
        )
        .await
        .expect("insert batch");
        assert!(interest_weight(&pool, "u1", "music").await.is_none());

        // Exactly 80% completion: threshold is inclusive.
        insert_batch(
            &pool,
            &[event("u1", "v1", TelemetryEventType::WatchTime, Some(8000))],
        )
        .await
        .expect("insert batch");
        let weight = interest_weight(&pool, "u1", "music").await.expect("weight");
        assert!((weight - INTEREST_DELTA_WATCH_COMPLETE).abs() < 1e-9);
    }

    #[sqlx::test]
    async fn test_interest_weight_is_clamped(pool: SqlitePool) {
        seed_user(&pool, "u1").await;
        seed_video(&pool, "v1", "u1", 10).await;
        seed_tag(&pool, "v1", "gaming").await;

        // Pre-seed a weight close to the upper bound.
        sqlx::query!(
            "INSERT INTO user_interests (user_id, tag, weight, updated_at) VALUES ('u1', 'gaming', 1.0, 0)"
        )
        .execute(&pool)
        .await
        .expect("seed interest");

        insert_batch(&pool, &[event("u1", "v1", TelemetryEventType::Like, None)])
            .await
            .expect("insert batch");
        let weight = interest_weight(&pool, "u1", "gaming")
            .await
            .expect("weight");
        assert!((weight - INTEREST_WEIGHT_MAX).abs() < 1e-9);

        // And the lower bound symmetrically.
        sqlx::query!(
            "UPDATE user_interests SET weight = -1.0 WHERE user_id = 'u1' AND tag = 'gaming'"
        )
        .execute(&pool)
        .await
        .expect("reset interest");

        insert_batch(&pool, &[event("u1", "v1", TelemetryEventType::Skip, None)])
            .await
            .expect("insert batch");
        let weight = interest_weight(&pool, "u1", "gaming")
            .await
            .expect("weight");
        assert!((weight - INTEREST_WEIGHT_MIN).abs() < 1e-9);
    }
}

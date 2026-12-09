use sqlx::SqlitePool;
use tracing::instrument;

/// Pre-computed feed-ranking scores for a single video.
#[derive(Debug, Clone, Default, PartialEq, sqlx::FromRow)]
pub struct VideoScore {
    pub video_id: String,
    pub quality_score: f64,
    pub completion_score: f64,
    pub trending_score: f64,
    pub updated_at: i64,
}

/// Stores (or replaces) the pre-computed scores for `video_id`.
///
/// `updated_at` is set to the current unix timestamp.
#[instrument(skip(pool))]
pub async fn upsert_video_score(
    pool: &SqlitePool,
    video_id: &str,
    quality_score: f64,
    completion_score: f64,
    trending_score: f64,
) -> Result<VideoScore, sqlx::Error> {
    let updated_at = chrono::Utc::now().timestamp();

    sqlx::query(
        r#"
        INSERT INTO video_scores (video_id, quality_score, completion_score, trending_score, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET
            quality_score = excluded.quality_score,
            completion_score = excluded.completion_score,
            trending_score = excluded.trending_score,
            updated_at = excluded.updated_at
        "#,
    )
    .bind(video_id)
    .bind(quality_score)
    .bind(completion_score)
    .bind(trending_score)
    .bind(updated_at)
    .execute(pool)
    .await?;

    Ok(VideoScore {
        video_id: video_id.to_string(),
        quality_score,
        completion_score,
        trending_score,
        updated_at,
    })
}

/// Recomputes and upserts feed-ranking scores for every ready public video.
///
/// `quality_score` uses Bayesian smoothing over the total view count and the
/// average watch-time completion rate; `trending_score` is the recent view
/// velocity (views in the last 24h over views in the last 7d).
#[instrument(skip(pool))]
pub async fn recompute_video_scores(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let videos: Vec<(String, i64)> = sqlx::query_as(
        r#"
        SELECT id, duration_seconds
        FROM videos
        WHERE status = 'ready' AND visibility = 'public'
        "#,
    )
    .fetch_all(pool)
    .await?;

    for (video_id, duration_seconds) in videos {
        // Total views: prefer the authoritative `video_stats.view_count` counter;
        // fall back to the count of telemetry `view` events when no stats row
        // exists yet (e.g. freshly seeded telemetry-only test data).
        let stats_views: Option<i64> =
            sqlx::query_scalar("SELECT view_count FROM video_stats WHERE video_id = ?")
                .bind(&video_id)
                .fetch_optional(pool)
                .await?;
        let views_total = match stats_views {
            Some(v) => v,
            None => sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM telemetry_events WHERE video_id = ? AND event_type = 'view'",
            )
            .bind(&video_id)
            .fetch_one(pool)
            .await?,
        };

        // Completion rate from `watch_time` telemetry events.
        let watch_count: i64 = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM telemetry_events WHERE video_id = ? AND event_type = 'watch_time'",
        )
        .bind(&video_id)
        .fetch_one(pool)
        .await?;
        let avg_watch: Option<f64> = sqlx::query_scalar::<_, Option<f64>>(
            "SELECT AVG(watch_time_ms) FROM telemetry_events WHERE video_id = ? AND event_type = 'watch_time'",
        )
        .bind(&video_id)
        .fetch_one(pool)
        .await?;

        let completion_rate = if watch_count == 0 {
            0.5
        } else {
            let denom = if duration_seconds <= 0 {
                1.0
            } else {
                duration_seconds as f64 * 1000.0
            };
            (avg_watch.unwrap_or(0.0) / denom).clamp(0.0, 1.0)
        };

        let quality_score =
            (views_total as f64 * completion_rate + 100.0 * 0.5) / (views_total as f64 + 100.0);

        // Trending velocity from recent telemetry `view` events.
        let views_24h: i64 = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM telemetry_events WHERE video_id = ? AND event_type = 'view' AND created_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day')",
        )
        .bind(&video_id)
        .fetch_one(pool)
        .await?;

        let views_7d: i64 = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM telemetry_events WHERE video_id = ? AND event_type = 'view' AND created_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-7 days')",
        )
        .bind(&video_id)
        .fetch_one(pool)
        .await?;

        let trending_score = views_24h as f64 / (views_7d as f64).max(1.0);

        upsert_video_score(
            pool,
            &video_id,
            quality_score,
            completion_rate,
            trending_score,
        )
        .await?;
    }

    Ok(())
}

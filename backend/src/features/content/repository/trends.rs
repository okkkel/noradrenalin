use sqlx::SqlitePool;
use tracing::instrument;

use crate::features::content::types::TrendItem;

/// Aggregates trending tags over videos created since `since_ts`.
///
/// Each row: tag, number of videos carrying it, summed views of those videos.
/// Ordered by views (then video count, then tag) — stable across ties.
///
/// Top-5 private accounts: trends have no viewer context, so videos from
/// `private_account = 1` creators are excluded entirely.
#[instrument(skip(pool))]
pub async fn get_trending_tags(
    pool: &SqlitePool,
    since_ts: i64,
    limit: i64,
) -> Result<Vec<TrendItem>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"
        SELECT
            vt.tag AS tag,
            COUNT(*) AS video_count,
            COALESCE(SUM(vs.view_count), 0) AS view_count
        FROM video_tags vt
        JOIN videos v ON v.id = vt.video_id
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE v.status = 'ready'
          AND v.visibility = 'public'
          AND v.created_at >= ?
          AND COALESCE((
              SELECT us.private_account FROM user_settings us
              WHERE us.user_id = v.creator_id
          ), 0) = 0
        GROUP BY vt.tag
        ORDER BY view_count DESC, video_count DESC, vt.tag ASC
        LIMIT ?
        "#,
        since_ts,
        limit
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| TrendItem {
            tag: row.tag,
            video_count: row.video_count,
            view_count: row.view_count,
        })
        .collect())
}

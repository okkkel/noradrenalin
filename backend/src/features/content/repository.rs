use sqlx::SqlitePool;

use crate::features::content::types::{FeedVideo, VideoAuthor};

/// Retrieves a paginated list of ready, public videos for the feed.
///
/// Joins videos with their authors. Filters by status='ready' and
/// visibility='public'. Uses cursor-based pagination (created_at timestamp).
///
/// # Arguments
/// * `pool` - Database connection pool.
/// * `cursor` - Optional timestamp cursor for pagination (exclusive upper bound).
/// * `limit` - Maximum number of videos to return.
///
/// # Returns
/// Vector of `FeedVideo` with author info, sorted newest first.
pub async fn get_feed_videos(
    pool: &SqlitePool,
    cursor: Option<i64>,
    limit: i64,
) -> Result<Vec<FeedVideo>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"
        SELECT
            v.id as video_id,
            v.title,
            v.description,
            v.duration_seconds,
            v.hls_playlist_url,
            v.thumbnail_url,
            v.status,
            v.views_count,
            v.likes_count,
            v.created_at,
            u.id as author_id,
            u.name as author_name,
            u.username as author_username,
            u.picture_url as author_picture_url
        FROM videos v
        JOIN users u ON u.id = v.creator_id
        WHERE v.status = 'ready'
          AND v.visibility = 'public'
          AND (? IS NULL OR v.created_at < ?)
        ORDER BY v.created_at DESC
        LIMIT ?
        "#,
        cursor,
        cursor,
        limit
    )
    .fetch_all(pool)
    .await?;

    let videos = rows
        .into_iter()
        .map(|row| {
            let stream_url = row.hls_playlist_url.unwrap_or_default();
            FeedVideo {
                id: row.video_id.clone(),
                title: row.title,
                description: row.description,
                duration_seconds: row.duration_seconds,
                thumbnail_url: row.thumbnail_url,
                stream_url,
                share_url: format!("/video/{}", row.video_id),
                author: VideoAuthor {
                    id: row.author_id,
                    username: row.author_username,
                    display_name: row.author_name,
                    avatar_url: row.author_picture_url,
                },
                created_at: chrono::DateTime::from_timestamp(row.created_at, 0)
                    .map(|dt| dt.to_rfc3339())
                    .unwrap_or_else(|| row.created_at.to_string()),
                status: row.status,
                views_count: row.views_count,
                likes_count: row.likes_count,
            }
        })
        .collect();

    Ok(videos)
}

/// Retrieves videos for the discover page (no cursor, fixed limit).
///
/// Reuses the feed query without cursor for trending content.
pub async fn get_discover_videos(
    pool: &SqlitePool,
    limit: i64,
) -> Result<Vec<FeedVideo>, sqlx::Error> {
    get_feed_videos(pool, None, limit).await
}

use sqlx::SqlitePool;

use crate::features::content::types::{FeedVideo, VideoAuthor};

/// Separator used with `GROUP_CONCAT` to encode tag lists in a single column.
const TAG_SEPARATOR: char = '\u{1f}';

/// Splits a `GROUP_CONCAT`-encoded tag list back into individual tags.
pub(crate) fn split_tags(raw: &str) -> Vec<String> {
    raw.split(TAG_SEPARATOR)
        .filter(|tag| !tag.is_empty())
        .map(str::to_string)
        .collect()
}

/// Retrieves a paginated list of ready, public videos for the feed.
///
/// Joins videos with their authors. Filters by status='ready' and
/// visibility='public'. Uses cursor-based pagination (created_at timestamp).
/// Interaction counters come from `video_stats` (source of truth), tags from
/// `video_tags` — see `CONTRACTS.md`.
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
            COALESCE(vs.view_count, 0) as views_count,
            COALESCE(vs.like_count, 0) as likes_count,
            COALESCE(vs.comment_count, 0) as comment_count,
            COALESCE(vs.share_count, 0) as share_count,
            COALESCE((
                SELECT GROUP_CONCAT(vt.tag, char(31))
                FROM video_tags vt
                WHERE vt.video_id = v.id
            ), '') as tags,
            v.created_at,
            u.id as author_id,
            u.name as author_name,
            u.username as author_username,
            u.picture_url as author_picture_url
        FROM videos v
        JOIN users u ON u.id = v.creator_id
        LEFT JOIN video_stats vs ON vs.video_id = v.id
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
                tags: split_tags(&row.tags),
                duration_seconds: row.duration_seconds,
                thumbnail_url: row.thumbnail_url,
                stream_url,
                share_url: format!("/video/{}", row.video_id),
                author: VideoAuthor {
                    id: row.author_id,
                    username: row.author_username,
                    display_name: row.author_name,
                    avatar_url: row.author_picture_url,
                    is_following: None,
                },
                created_at: chrono::DateTime::from_timestamp(row.created_at, 0)
                    .map(|dt| dt.to_rfc3339())
                    .unwrap_or_else(|| row.created_at.to_string()),
                status: row.status,
                views_count: row.views_count,
                likes_count: row.likes_count,
                comment_count: row.comment_count,
                share_count: row.share_count,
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

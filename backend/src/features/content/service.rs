use sqlx::SqlitePool;

use crate::core::error::AppError;
use crate::features::content::repository;
use crate::features::content::types::{FeedQuery, FeedResponse, FeedVideo};

/// Retrieves a paginated feed of videos for the "For You" page.
///
/// Uses cursor-based pagination for efficient infinite scrolling. Returns one
/// extra video to determine if there's a next page, then pops it if needed.
///
/// # Arguments
/// * `pool` - Database connection pool.
/// * `query` - Feed query parameters (cursor, limit).
///
/// # Returns
/// `FeedResponse` containing videos and optional next cursor.
pub async fn get_feed(pool: &SqlitePool, query: FeedQuery) -> Result<FeedResponse, AppError> {
    let limit = query.limit.unwrap_or(10).clamp(1, 50);
    let cursor = query.cursor.as_deref().and_then(|c| c.parse::<i64>().ok());

    let mut videos = repository::get_feed_videos(pool, cursor, limit + 1).await?;
    let next_cursor = if videos.len() as i64 > limit {
        videos.pop();
        videos.last().and_then(|v| {
            chrono::DateTime::parse_from_rfc3339(&v.created_at)
                .ok()
                .map(|dt| dt.timestamp().to_string())
        })
    } else {
        None
    };

    Ok(FeedResponse {
        videos,
        next_cursor,
    })
}

/// Retrieves videos for the "Discover" page.
///
/// Returns a fixed set of trending/featured videos (not personalized).
///
/// # Arguments
/// * `pool` - Database connection pool.
///
/// # Returns
/// Vector of `FeedVideo` items for discovery.
pub async fn get_discover(pool: &SqlitePool) -> Result<Vec<FeedVideo>, AppError> {
    let videos = repository::get_discover_videos(pool, 20).await?;
    Ok(videos)
}

use uuid::Uuid;

use crate::core::config::AppState;
use crate::features::content::repository as content_repository;
use crate::features::users::error::UsersError;
use crate::features::users::types::{
    VIDEO_LIST_PAGE_DEFAULT, VIDEO_LIST_PAGE_MAX, VideoListQuery, VideoListResponse,
};

/// One page of the saved-videos list.
pub async fn get_saved_videos(
    state: &AppState,
    user_id: Uuid,
    query: VideoListQuery,
) -> Result<VideoListResponse, UsersError> {
    let user_id = user_id.to_string();
    let (limit, cursor) = prepare_list_query(&query);
    let share_base =
        content_repository::resolve_public_base_url(state.config.public_app_url.as_deref());

    let mut rows =
        content_repository::list_saved_videos(&state.db, &user_id, cursor, &share_base, limit + 1)
            .await?;

    Ok(paginate_list(&mut rows, limit))
}

/// One page of the liked-videos list.
pub async fn get_liked_videos(
    state: &AppState,
    user_id: Uuid,
    query: VideoListQuery,
) -> Result<VideoListResponse, UsersError> {
    let user_id = user_id.to_string();
    let (limit, cursor) = prepare_list_query(&query);
    let share_base =
        content_repository::resolve_public_base_url(state.config.public_app_url.as_deref());

    let mut rows =
        content_repository::list_liked_videos(&state.db, &user_id, cursor, &share_base, limit + 1)
            .await?;

    Ok(paginate_list(&mut rows, limit))
}

/// Parses cursor/limit of a saved/liked list query.
fn prepare_list_query(query: &VideoListQuery) -> (i64, Option<(i64, String)>) {
    let limit = query
        .limit
        .unwrap_or(VIDEO_LIST_PAGE_DEFAULT)
        .clamp(1, VIDEO_LIST_PAGE_MAX);

    let cursor = query.cursor.as_deref().and_then(parse_list_cursor);
    if query.cursor.is_some() && cursor.is_none() {
        tracing::warn!("video list cursor could not be parsed – serving a fresh first page");
    }

    (limit, cursor)
}

/// Truncates to `limit` and derives the `nextCursor` from the last kept row.
fn paginate_list(rows: &mut Vec<content_repository::ListedVideo>, limit: i64) -> VideoListResponse {
    let next_cursor = if rows.len() as i64 > limit {
        rows.pop();
        rows.last()
            .map(|row| encode_list_cursor(row.created_at, &row.video.id))
    } else {
        None
    };

    VideoListResponse {
        videos: rows.drain(..).map(|row| row.video).collect(),
        next_cursor,
    }
}

/// `"<created_at>:<video_id>"` (same keyset encoding as the discover search).
pub fn encode_list_cursor(created_at: i64, video_id: &str) -> String {
    format!("{created_at}:{video_id}")
}

pub fn parse_list_cursor(raw: &str) -> Option<(i64, String)> {
    let (created_at, video_id) = raw.split_once(':')?;
    let created_at = created_at.parse::<i64>().ok()?;
    if video_id.is_empty() {
        return None;
    }
    Some((created_at, video_id.to_string()))
}

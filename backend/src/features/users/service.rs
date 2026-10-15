use sqlx::SqlitePool;

use crate::features::users::repository;
use crate::features::users::types::{UserProfile, UserVideosResponse};

/// Retrieves a user's public profile by ID from the perspective of `viewer_id`.
pub async fn get_user_profile(
    pool: &SqlitePool,
    user_id: &str,
    viewer_id: Option<&str>,
) -> Result<Option<UserProfile>, sqlx::Error> {
    repository::find_user_profile_by_id(pool, user_id, viewer_id).await
}

/// Retrieves the authenticated user's full profile (includes email).
pub async fn get_my_profile(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<Option<UserProfile>, sqlx::Error> {
    repository::find_user_profile_by_id_full(pool, user_id, Some(user_id)).await
}

/// Retrieves all videos for a user.
/// If `is_owner` is true, includes all video statuses. Otherwise, only public/ready videos.
/// `public_app_url` is used to build absolute share links (with dev fallback).
pub async fn get_user_videos(
    pool: &SqlitePool,
    user_id: &str,
    is_owner: bool,
    public_app_url: Option<&str>,
) -> Result<UserVideosResponse, sqlx::Error> {
    let share_base = crate::features::content::repository::resolve_public_base_url(public_app_url);
    let videos = repository::get_user_videos(pool, user_id, is_owner, &share_base).await?;
    let total = videos.len();
    Ok(UserVideosResponse { videos, total })
}
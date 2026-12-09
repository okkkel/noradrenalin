use sqlx::SqlitePool;
use tracing::instrument;

use crate::features::social::error::SocialError;
use crate::features::social::repository::{self, FollowListEntry};
use crate::features::social::types::{FollowResponse, UserListQuery, UserListResponse};
use crate::features::users::types::FollowStatus;

use super::common;

/// Follows `target_id` on behalf of `viewer_id`.
#[instrument(skip(pool))]
pub async fn follow_user(
    pool: &SqlitePool,
    viewer_id: &str,
    target_id: &str,
) -> Result<FollowResponse, SocialError> {
    if viewer_id == target_id {
        return Err(SocialError::BadRequest(
            "You cannot follow yourself".to_string(),
        ));
    }
    common::ensure_user_exists(pool, target_id).await?;

    let already_following = repository::is_following(pool, viewer_id, target_id).await?;
    let mut notification_kind = None;

    if repository::private_account_enabled(pool, target_id).await? {
        if !already_following {
            match repository::find_follow_request(pool, viewer_id, target_id).await? {
                Some(row) if row.status == "accepted" => {
                    repository::follow(pool, viewer_id, target_id).await?;
                    notification_kind = Some("follow");
                }
                _ => {
                    repository::open_follow_request(pool, viewer_id, target_id).await?;
                    notification_kind = Some("followRequest");
                }
            }
        }
    } else {
        repository::follow(pool, viewer_id, target_id).await?;
        if !already_following {
            notification_kind = Some("follow");
        }
    }

    if let Some(kind) = notification_kind {
        crate::features::notifications::service::create_notification_best_effort(
            pool,
            target_id,
            Some(viewer_id),
            kind,
            None,
            None,
            None,
        )
        .await;
    }

    let follow_status = repository::follow_status(pool, viewer_id, target_id).await?;
    let followers_count = repository::count_followers(pool, target_id).await?;

    Ok(FollowResponse {
        is_following: follow_status == FollowStatus::Following,
        followers_count,
        follow_status,
    })
}

/// Unfollows `target_id` on behalf of `viewer_id`.
#[instrument(skip(pool))]
pub async fn unfollow_user(
    pool: &SqlitePool,
    viewer_id: &str,
    target_id: &str,
) -> Result<FollowResponse, SocialError> {
    if viewer_id == target_id {
        return Err(SocialError::BadRequest(
            "You cannot unfollow yourself".to_string(),
        ));
    }
    common::ensure_user_exists(pool, target_id).await?;

    repository::unfollow(pool, viewer_id, target_id).await?;
    repository::cancel_follow_request(pool, viewer_id, target_id).await?;

    let follow_status = repository::follow_status(pool, viewer_id, target_id).await?;
    let followers_count = repository::count_followers(pool, target_id).await?;

    Ok(FollowResponse {
        is_following: follow_status == FollowStatus::Following,
        followers_count,
        follow_status,
    })
}

/// Lists followers of `user_id` with `(created_at, id)` keyset pagination.
#[instrument(skip(pool, query))]
pub async fn list_followers(
    pool: &SqlitePool,
    viewer_id: &str,
    user_id: &str,
    query: UserListQuery,
) -> Result<UserListResponse, SocialError> {
    common::ensure_user_exists(pool, user_id).await?;

    let cursor = common::parse_cursor(query.cursor.as_deref())?;
    let limit = query
        .limit
        .unwrap_or(common::DEFAULT_LIST_LIMIT)
        .clamp(1, common::MAX_LIST_LIMIT);

    let mut entries =
        repository::list_followers(pool, viewer_id, user_id, cursor, limit + 1).await?;
    let next_cursor = common::maybe_next_cursor(&mut entries, limit);

    Ok(UserListResponse {
        users: entries
            .into_iter()
            .map(FollowListEntry::into_author)
            .collect(),
        next_cursor,
    })
}

/// Lists the users that `user_id` follows (same pagination contract).
#[instrument(skip(pool, query))]
pub async fn list_following(
    pool: &SqlitePool,
    viewer_id: &str,
    user_id: &str,
    query: UserListQuery,
) -> Result<UserListResponse, SocialError> {
    common::ensure_user_exists(pool, user_id).await?;

    let cursor = common::parse_cursor(query.cursor.as_deref())?;
    let limit = query
        .limit
        .unwrap_or(common::DEFAULT_LIST_LIMIT)
        .clamp(1, common::MAX_LIST_LIMIT);

    let mut entries =
        repository::list_following(pool, viewer_id, user_id, cursor, limit + 1).await?;
    let next_cursor = common::maybe_next_cursor(&mut entries, limit);

    Ok(UserListResponse {
        users: entries
            .into_iter()
            .map(FollowListEntry::into_author)
            .collect(),
        next_cursor,
    })
}

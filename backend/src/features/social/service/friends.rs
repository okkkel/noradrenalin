use sqlx::SqlitePool;
use tracing::instrument;

use crate::features::content::types::VideoAuthor;
use crate::features::social::error::SocialError;
use crate::features::social::repository;
use crate::features::social::types::{
    FriendRequestsResponse, FriendshipStatusResponse, UserListResponse,
};

use super::common;

/// Lists the accepted friends of the viewer.
#[instrument(skip(pool))]
pub async fn list_friends(
    pool: &SqlitePool,
    viewer_id: &str,
) -> Result<UserListResponse, SocialError> {
    let users: Vec<VideoAuthor> = repository::list_friends(pool, viewer_id).await?;
    Ok(UserListResponse {
        users,
        next_cursor: None,
    })
}

/// Lists incoming pending friend requests for the viewer.
#[instrument(skip(pool))]
pub async fn list_friend_requests(
    pool: &SqlitePool,
    viewer_id: &str,
) -> Result<FriendRequestsResponse, SocialError> {
    Ok(FriendRequestsResponse {
        requests: repository::list_incoming_requests(pool, viewer_id).await?,
    })
}

/// Sends a friend request.
#[instrument(skip(pool))]
pub async fn request_friend(
    pool: &SqlitePool,
    viewer_id: &str,
    target_id: &str,
) -> Result<FriendshipStatusResponse, SocialError> {
    if viewer_id == target_id {
        return Err(SocialError::BadRequest(
            "You cannot send a friend request to yourself".to_string(),
        ));
    }
    common::ensure_user_exists(pool, target_id).await?;

    let (user_low, user_high) = common::ordered_pair(viewer_id, target_id);
    let (status, opened) = match repository::find_friendship(pool, &user_low, &user_high).await? {
        Some(row) if row.status == "accepted" => ("accepted", false),
        Some(row) if row.status == "pending" => ("pending", false),
        _ => {
            repository::open_friend_request(pool, &user_low, &user_high, viewer_id).await?;
            ("pending", true)
        }
    };

    if opened {
        crate::features::notifications::service::create_notification_best_effort(
            pool,
            target_id,
            Some(viewer_id),
            "friendRequest",
            None,
            None,
            None,
        )
        .await;
    }

    Ok(FriendshipStatusResponse {
        user_id: target_id.to_string(),
        status: status.to_string(),
    })
}

/// Accepts an incoming request.
#[instrument(skip(pool))]
pub async fn accept_friend_request(
    pool: &SqlitePool,
    viewer_id: &str,
    requester_id: &str,
) -> Result<FriendshipStatusResponse, SocialError> {
    if viewer_id == requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can accept a friend request".to_string(),
        ));
    }

    let (user_low, user_high) = common::ordered_pair(viewer_id, requester_id);
    let row = repository::find_friendship(pool, &user_low, &user_high)
        .await?
        .ok_or_else(|| SocialError::NotFound("Friend request not found".to_string()))?;

    if row.requested_by != requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can accept a friend request".to_string(),
        ));
    }

    let was_pending = row.status == "pending";
    match row.status.as_str() {
        "accepted" => {}
        "pending" => {
            repository::set_friendship_status(pool, &user_low, &user_high, "accepted").await?
        }
        _ => {
            return Err(SocialError::Conflict(
                "Friend request is no longer pending".to_string(),
            ));
        }
    }

    if was_pending {
        crate::features::notifications::service::create_notification_best_effort(
            pool,
            requester_id,
            Some(viewer_id),
            "friendAccepted",
            None,
            None,
            None,
        )
        .await;
    }

    Ok(FriendshipStatusResponse {
        user_id: requester_id.to_string(),
        status: "accepted".to_string(),
    })
}

/// Declines an incoming request.
#[instrument(skip(pool))]
pub async fn decline_friend_request(
    pool: &SqlitePool,
    viewer_id: &str,
    requester_id: &str,
) -> Result<FriendshipStatusResponse, SocialError> {
    if viewer_id == requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can decline a friend request".to_string(),
        ));
    }

    let (user_low, user_high) = common::ordered_pair(viewer_id, requester_id);
    let row = repository::find_friendship(pool, &user_low, &user_high)
        .await?
        .ok_or_else(|| SocialError::NotFound("Friend request not found".to_string()))?;

    if row.requested_by != requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can decline a friend request".to_string(),
        ));
    }

    match row.status.as_str() {
        "declined" => {}
        "accepted" => {
            return Err(SocialError::Conflict(
                "You are already friends with this user".to_string(),
            ));
        }
        _ => repository::set_friendship_status(pool, &user_low, &user_high, "declined").await?,
    }

    Ok(FriendshipStatusResponse {
        user_id: requester_id.to_string(),
        status: "declined".to_string(),
    })
}

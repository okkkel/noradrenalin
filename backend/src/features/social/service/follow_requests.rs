use sqlx::SqlitePool;
use tracing::instrument;

use crate::features::social::error::SocialError;
use crate::features::social::repository;
use crate::features::social::types::{
    FollowRequestStatusResponse, FollowRequestsResponse,
};

use super::common;

/// Lists incoming pending follow requests for the viewer.
#[instrument(skip(pool))]
pub async fn list_follow_requests(
    pool: &SqlitePool,
    viewer_id: &str,
) -> Result<FollowRequestsResponse, SocialError> {
    Ok(FollowRequestsResponse {
        requests: repository::list_incoming_follow_requests(pool, viewer_id).await?,
    })
}

/// Accepts an incoming follow request.
#[instrument(skip(pool))]
pub async fn accept_follow_request(
    pool: &SqlitePool,
    viewer_id: &str,
    requester_id: &str,
) -> Result<FollowRequestStatusResponse, SocialError> {
    if viewer_id == requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can accept a follow request".to_string(),
        ));
    }
    common::ensure_user_exists(pool, requester_id).await?;

    let row = repository::find_follow_request(pool, requester_id, viewer_id)
        .await?
        .ok_or_else(|| SocialError::NotFound("Follow request not found".to_string()))?;

    let was_pending = row.status == "pending";
    match row.status.as_str() {
        "accepted" | "pending" => {
            repository::accept_follow_request(pool, requester_id, viewer_id).await?
        }
        _ => {
            return Err(SocialError::Conflict(
                "Follow request is no longer pending".to_string(),
            ));
        }
    }

    if was_pending {
        crate::features::notifications::service::create_notification_best_effort(
            pool,
            requester_id,
            Some(viewer_id),
            "followAccepted",
            None,
            None,
            None,
        )
        .await;
    }

    Ok(FollowRequestStatusResponse {
        user_id: requester_id.to_string(),
        status: "accepted".to_string(),
    })
}

/// Declines an incoming follow request.
#[instrument(skip(pool))]
pub async fn decline_follow_request(
    pool: &SqlitePool,
    viewer_id: &str,
    requester_id: &str,
) -> Result<FollowRequestStatusResponse, SocialError> {
    if viewer_id == requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can decline a follow request".to_string(),
        ));
    }
    common::ensure_user_exists(pool, requester_id).await?;

    let row = repository::find_follow_request(pool, requester_id, viewer_id)
        .await?
        .ok_or_else(|| SocialError::NotFound("Follow request not found".to_string()))?;

    match row.status.as_str() {
        "declined" => {}
        "accepted" => {
            return Err(SocialError::Conflict(
                "You already accepted this follow request".to_string(),
            ));
        }
        _ => {
            repository::set_follow_request_status(pool, requester_id, viewer_id, "declined").await?
        }
    }

    Ok(FollowRequestStatusResponse {
        user_id: requester_id.to_string(),
        status: "declined".to_string(),
    })
}
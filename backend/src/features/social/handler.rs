use axum::{
    Extension, Json,
    extract::{Path, Query},
};
use uuid::Uuid;

use crate::core::config::AppState;

use std::sync::Arc;

use crate::features::social::error::SocialError;
use crate::features::social::service;
use crate::features::social::types::{
    FollowRequestStatusResponse, FollowRequestsResponse, FollowResponse, FriendRequestBody,
    FriendRequestsResponse, FriendshipStatusResponse, UserListQuery, UserListResponse,
    UserSearchItem, UserSearchQuery,
};

#[utoipa::path(
    post,
    path = "/api/users/{id}/follow",
    params(("id" = String, Path, description = "User ID to follow")),
    responses(
        (status = 200, description = "Followed (public account) or pending follow request created (private account) — both idempotent", body = FollowResponse),
        (status = 400, description = "Cannot follow yourself"),
        (status = 404, description = "User not found")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn follow_user(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<Json<FollowResponse>, SocialError> {
    let response = service::follow_user(&state.db, &viewer_id.to_string(), &id).await?;
    Ok(Json(response))
}

#[utoipa::path(
    delete,
    path = "/api/users/{id}/follow",
    params(("id" = String, Path, description = "User ID to unfollow")),
    responses(
        (status = 200, description = "Unfollowed (idempotent)", body = FollowResponse),
        (status = 400, description = "Cannot unfollow yourself"),
        (status = 404, description = "User not found")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn unfollow_user(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<Json<FollowResponse>, SocialError> {
    let response = service::unfollow_user(&state.db, &viewer_id.to_string(), &id).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/users/{id}/followers",
    params(
        ("id" = String, Path, description = "User ID"),
        UserListQuery
    ),
    responses(
        (status = 200, description = "Followers page", body = UserListResponse),
        (status = 400, description = "Invalid cursor"),
        (status = 404, description = "User not found")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn list_followers(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
    Query(query): Query<UserListQuery>,
) -> Result<Json<UserListResponse>, SocialError> {
    let response = service::list_followers(&state.db, &viewer_id.to_string(), &id, query).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/users/{id}/following",
    params(
        ("id" = String, Path, description = "User ID"),
        UserListQuery
    ),
    responses(
        (status = 200, description = "Following page", body = UserListResponse),
        (status = 400, description = "Invalid cursor"),
        (status = 404, description = "User not found")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn list_following(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
    Query(query): Query<UserListQuery>,
) -> Result<Json<UserListResponse>, SocialError> {
    let response = service::list_following(&state.db, &viewer_id.to_string(), &id, query).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/users/search",
    params(UserSearchQuery),
    responses(
        (status = 200, description = "Matching users", body = Vec<UserSearchItem>),
        (status = 400, description = "Query too short")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn search_users(
    Extension(state): Extension<Arc<AppState>>,
    Query(query): Query<UserSearchQuery>,
) -> Result<Json<Vec<UserSearchItem>>, SocialError> {
    let users = service::search_users(&state.db, &query.q, query.limit).await?;
    Ok(Json(users))
}

#[utoipa::path(
    get,
    path = "/api/friends",
    responses(
        (status = 200, description = "Accepted friends", body = UserListResponse)
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn list_friends(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
) -> Result<Json<UserListResponse>, SocialError> {
    let response = service::list_friends(&state.db, &viewer_id.to_string()).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/friends/requests",
    responses(
        (status = 200, description = "Incoming pending friend requests", body = FriendRequestsResponse)
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn list_friend_requests(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
) -> Result<Json<FriendRequestsResponse>, SocialError> {
    let response = service::list_friend_requests(&state.db, &viewer_id.to_string()).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/friends/requests",
    request_body = FriendRequestBody,
    responses(
        (status = 200, description = "Request sent or already known (idempotent)", body = FriendshipStatusResponse),
        (status = 400, description = "Cannot send a request to yourself"),
        (status = 404, description = "User not found")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn send_friend_request(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Json(body): Json<FriendRequestBody>,
) -> Result<Json<FriendshipStatusResponse>, SocialError> {
    let response =
        service::request_friend(&state.db, &viewer_id.to_string(), &body.user_id).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/friends/requests/{id}/accept",
    params(("id" = String, Path, description = "User ID of the requester")),
    responses(
        (status = 200, description = "Accepted (idempotent)", body = FriendshipStatusResponse),
        (status = 403, description = "Only the recipient can accept"),
        (status = 404, description = "Friend request not found"),
        (status = 409, description = "Request is no longer pending")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn accept_friend_request(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<Json<FriendshipStatusResponse>, SocialError> {
    let response = service::accept_friend_request(&state.db, &viewer_id.to_string(), &id).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/friends/requests/{id}/decline",
    params(("id" = String, Path, description = "User ID of the requester")),
    responses(
        (status = 200, description = "Declined (idempotent)", body = FriendshipStatusResponse),
        (status = 403, description = "Only the recipient can decline"),
        (status = 404, description = "Friend request not found"),
        (status = 409, description = "Already friends")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn decline_friend_request(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<Json<FriendshipStatusResponse>, SocialError> {
    let response = service::decline_friend_request(&state.db, &viewer_id.to_string(), &id).await?;
    Ok(Json(response))
}

/// Lists incoming pending follow requests (`GET /api/users/me/follow-requests`).
///
/// Only pending requests towards the caller are listed; requesters that are
/// banned or soft-deleted are filtered out.
#[utoipa::path(
    get,
    path = "/api/users/me/follow-requests",
    responses(
        (status = 200, description = "Incoming pending follow requests", body = FollowRequestsResponse),
        (status = 401, description = "Unauthorized")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn list_follow_requests(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
) -> Result<Json<FollowRequestsResponse>, SocialError> {
    let response = service::list_follow_requests(&state.db, &viewer_id.to_string()).await?;
    Ok(Json(response))
}

/// Accepts an incoming follow request
/// (`POST /api/users/me/follow-requests/{id}/accept`).
///
/// The path parameter is the user id of the **requester**; only the recipient
/// (the caller) may accept. Creates the follow edge and marks the request
/// accepted; repeated accepts are idempotent.
#[utoipa::path(
    post,
    path = "/api/users/me/follow-requests/{id}/accept",
    params(("id" = String, Path, description = "User ID of the requester")),
    responses(
        (status = 200, description = "Accepted (idempotent), requester now follows the caller", body = FollowRequestStatusResponse),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Only the recipient can accept"),
        (status = 404, description = "Follow request not found"),
        (status = 409, description = "Follow request is no longer pending (declined)")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn accept_follow_request(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<Json<FollowRequestStatusResponse>, SocialError> {
    let response = service::accept_follow_request(&state.db, &viewer_id.to_string(), &id).await?;
    Ok(Json(response))
}

/// Declines an incoming follow request
/// (`POST /api/users/me/follow-requests/{id}/decline`).
///
/// The path parameter is the user id of the **requester**; only the recipient
/// may decline. Repeated declines are idempotent; declining an already accepted
/// request is a 409.
#[utoipa::path(
    post,
    path = "/api/users/me/follow-requests/{id}/decline",
    params(("id" = String, Path, description = "User ID of the requester")),
    responses(
        (status = 200, description = "Declined (idempotent)", body = FollowRequestStatusResponse),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Only the recipient can decline"),
        (status = 404, description = "Follow request not found"),
        (status = 409, description = "Request already accepted")
    ),
    security(("bearer_auth" = [])),
    tag = "social"
)]
#[tracing::instrument(skip(state))]
pub async fn decline_follow_request(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<Json<FollowRequestStatusResponse>, SocialError> {
    let response = service::decline_follow_request(&state.db, &viewer_id.to_string(), &id).await?;
    Ok(Json(response))
}

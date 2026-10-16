use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::features::content::types::VideoAuthor;

/// Response of `POST/DELETE /api/users/{id}/follow`.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FollowResponse {
    pub is_following: bool,
    pub followers_count: i64,
}

/// Paginated list of profile minis (followers, following, friends).
#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserListResponse {
    pub users: Vec<VideoAuthor>,
    pub next_cursor: Option<String>,
}

/// Cursor + limit for the profile-mini lists.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct UserListQuery {
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

/// Search result item. The shape is frozen — agent B consumes it for
/// @-mentions, so it must stay `[{ id, username, displayName, avatarUrl }]`.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserSearchItem {
    pub id: String,
    pub username: Option<String>,
    pub display_name: String,
    pub avatar_url: Option<String>,
}

/// Query parameters of `GET /api/users/search`.
#[derive(Debug, Deserialize, IntoParams)]
pub struct UserSearchQuery {
    pub q: String,
    pub limit: Option<i64>,
}

/// An incoming pending friend request shown in the friends UI.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FriendRequestItem {
    pub user: VideoAuthor,
    pub created_at: String,
}

/// Response of `GET /api/friends/requests`.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FriendRequestsResponse {
    pub requests: Vec<FriendRequestItem>,
}

/// Body of `POST /api/friends/requests`.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FriendRequestBody {
    pub user_id: String,
}

/// Result of a friendship mutation (request/accept/decline).
#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FriendshipStatusResponse {
    /// The other user of the friendship.
    pub user_id: String,
    /// `pending` | `accepted` | `declined` after the mutation.
    pub status: String,
}

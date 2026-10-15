use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct VideoAuthor {
    pub id: String,
    pub username: Option<String>,
    pub display_name: String,
    pub avatar_url: Option<String>,
    /// Whether the requesting viewer follows this author.
    /// `None` when no viewer context is available (e.g. plain feed listing).
    pub is_following: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FeedVideo {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub tags: Vec<String>,
    pub duration_seconds: i64,
    pub thumbnail_url: Option<String>,
    pub stream_url: String,
    pub share_url: String,
    pub author: VideoAuthor,
    pub created_at: String,
    pub status: String,
    pub views_count: i64,
    pub likes_count: i64,
    pub comment_count: i64,
    pub share_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FeedResponse {
    pub videos: Vec<FeedVideo>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct FeedQuery {
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

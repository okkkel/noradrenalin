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
    /// Number of users who bookmarked this video (`video_stats.save_count`).
    pub saves_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct FeedResponse {
    pub videos: Vec<FeedVideo>,
    pub next_cursor: Option<String>,
}

/// Feed ranking mode. `foryou` is the personalised score feed (default),
/// `following` restricts the same score order to followed creators.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum FeedMode {
    #[default]
    ForYou,
    Following,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct FeedQuery {
    pub cursor: Option<String>,
    pub limit: Option<i64>,
    /// `foryou` (default) or `following`.
    pub mode: Option<FeedMode>,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct DiscoverSearchQuery {
    /// Free-text query matched against title, description and tags.
    pub q: Option<String>,
    pub cursor: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct TrendsQuery {
    /// Window like `24h` or `7d` (default `24h`, clamped to 1h…30d).
    pub window: Option<String>,
}

/// One trending tag with its aggregate metadata.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TrendItem {
    pub tag: String,
    pub video_count: i64,
    pub view_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TrendsResponse {
    pub trends: Vec<TrendItem>,
}

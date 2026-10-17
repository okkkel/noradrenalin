use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// Response shape for like/dislike toggles.
///
/// Frozen contract, see `CONTRACTS.md`: `{ likeCount, dislikeCount, liked, disliked }`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReactionResponse {
    pub like_count: i64,
    pub dislike_count: i64,
    pub liked: bool,
    pub disliked: bool,
}

/// Response shape for `POST /api/videos/{id}/share`.
///
/// `share_url` is absolute when `config.public_app_url` is configured and a
/// relative `/video/{id}` path otherwise (fallback logged as a warning).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ShareResponse {
    pub share_count: i64,
    pub share_url: String,
}

/// Response shape for `POST /api/videos/{id}/view`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ViewCountResponse {
    pub view_count: i64,
}

/// The current viewer's own reaction, serialized as `"like" | "dislike" | null`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum MyReaction {
    Like,
    Dislike,
}

/// Reaction slot addressed by the toggle endpoints.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reaction {
    Like,
    Dislike,
}

/// Response shape for `POST`/`DELETE /api/videos/{id}/save` (idempotent).
///
/// Wave-2 contract, see `CONTRACTS.md` §13: `{ saved: boolean }` — `true`
/// after a save (including a repeated save), `false` after an un-save. The
/// later-added `savesCount` is an additive field, so clients that only read
/// `saved` keep working.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SaveResponse {
    pub saved: bool,
    /// Authoritative `video_stats.save_count` after the toggle.
    pub saves_count: i64,
}

/// Response shape for `GET /api/videos/{id}/stats`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct VideoStatsResponse {
    pub view_count: i64,
    pub like_count: i64,
    pub dislike_count: i64,
    pub share_count: i64,
    pub comment_count: i64,
    /// Number of users who bookmarked this video (`video_stats.save_count`).
    pub saves_count: i64,
    pub my_reaction: Option<MyReaction>,
    /// Whether the current viewer has saved this video (wave-2 addition).
    pub saved: bool,
}

/// Internal counter snapshot row returned by the repository.
#[derive(Debug, Clone)]
pub struct StatsRow {
    pub view_count: i64,
    pub like_count: i64,
    pub dislike_count: i64,
    pub share_count: i64,
    pub comment_count: i64,
    pub save_count: i64,
    pub liked: bool,
    pub disliked: bool,
    pub saved: bool,
}

/// Result of an idempotent save/un-save, read inside the repository
/// transaction: the viewer's resulting bookmark state plus the authoritative
/// save counter (`saved_videos` / `video_stats` cannot disagree).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SaveState {
    pub saved: bool,
    pub save_count: i64,
}

impl StatsRow {
    /// Collapses the mutually exclusive reaction flags into the contract value.
    pub fn my_reaction(&self) -> Option<MyReaction> {
        if self.liked {
            Some(MyReaction::Like)
        } else if self.disliked {
            Some(MyReaction::Dislike)
        } else {
            None
        }
    }

    /// Serializes the snapshot for the like/dislike toggle responses.
    pub fn reaction_response(&self) -> ReactionResponse {
        ReactionResponse {
            like_count: self.like_count,
            dislike_count: self.dislike_count,
            liked: self.liked,
            disliked: self.disliked,
        }
    }
}

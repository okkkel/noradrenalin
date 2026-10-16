use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// Public user profile information.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub id: String,
    pub username: Option<String>,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub created_at: String,
    pub videos_count: i64,
    pub followers_count: i64,
    pub following_count: i64,
    /// Whether the requesting viewer follows this user; `false` without viewer.
    pub is_following: bool,
}

/// Response for user's videos (includes all statuses for authenticated user).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserVideosResponse {
    pub videos: Vec<crate::features::content::types::FeedVideo>,
    pub total: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_user_profile_serialization() {
        let profile = UserProfile {
            id: "user-123".to_string(),
            username: Some("johndoe".to_string()),
            display_name: "John Doe".to_string(),
            email: Some("john@example.com".to_string()),
            avatar_url: Some("https://example.com/avatar.jpg".to_string()),
            created_at: "2024-01-01T00:00:00Z".to_string(),
            videos_count: 5,
            followers_count: 10,
            following_count: 3,
            is_following: true,
        };

        let json = serde_json::to_string(&profile).unwrap();
        assert!(json.contains("\"id\":\"user-123\""));
        assert!(json.contains("\"username\":\"johndoe\""));
        assert!(json.contains("\"displayName\":\"John Doe\""));
        assert!(json.contains("\"email\":\"john@example.com\""));
        assert!(json.contains("\"avatarUrl\":\"https://example.com/avatar.jpg\""));
        assert!(json.contains("\"createdAt\":\"2024-01-01T00:00:00Z\""));
        assert!(json.contains("\"videosCount\":5"));
        assert!(json.contains("\"followersCount\":10"));
        assert!(json.contains("\"followingCount\":3"));
        assert!(json.contains("\"isFollowing\":true"));
    }
}
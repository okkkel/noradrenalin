use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::features::content::types::FeedVideo;

/// Maximum display-name length (characters, after trimming).
pub const MAX_DISPLAY_NAME_CHARS: usize = 50;

/// Maximum bio length (characters, after trimming).
pub const MAX_BIO_CHARS: usize = 160;

/// Accepted avatar MIME types (mirrors the comment-image flow).
pub const ALLOWED_AVATAR_CONTENT_TYPES: &[&str] = &["image/jpeg", "image/png", "image/webp"];

/// Maximum accepted avatar size in bytes (5 MB).
pub const MAX_AVATAR_BYTES: i64 = 5 * 1024 * 1024;

/// Minimum length of a new password (`POST /api/users/me/password`).
pub const MIN_PASSWORD_CHARS: usize = 8;

/// Maximum accepted length of a base64url identity public key (wave 3).
///
/// A raw uncompressed P-256 point is 65 bytes ≈ 86 base64url characters; the
/// limit leaves headroom for future encodings without ever accepting blobs.
pub const MAX_PUBLIC_KEY_CHARS: usize = 128;

/// The only accepted identity key algorithm (`ecdh-p256`, wave 3 E2E).
pub const E2E_PUBLIC_KEY_ALG: &str = "ecdh-p256";

/// Default/maximum page size of the saved/liked video lists.
pub const VIDEO_LIST_PAGE_DEFAULT: i64 = 20;
pub const VIDEO_LIST_PAGE_MAX: i64 = 50;

/// Public user profile information.
///
/// Wave 2 additions (see `CONTRACTS.md` addendum): `bio` and `hasPassword`
/// (meaningful on `/me` only — `false` for other viewers) plus the P1
/// `likesCount` stat (sum of `video_stats.like_count` over the user's videos).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub id: String,
    pub username: Option<String>,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    /// Profile bio (`null` when unset).
    pub bio: Option<String>,
    pub created_at: String,
    pub videos_count: i64,
    pub followers_count: i64,
    pub following_count: i64,
    /// Sum of likes on the user's videos (P1 profile stat).
    pub likes_count: i64,
    /// Whether the requesting viewer follows this user; `false` without viewer.
    pub is_following: bool,
    /// Whether a password-based login exists for this user (admin_users row).
    pub has_password: bool,
}

/// Response for user's videos (includes all statuses for authenticated user).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserVideosResponse {
    pub videos: Vec<FeedVideo>,
    pub total: usize,
}

/// Deserializes a nullable patch field: missing → `None`, `null` → `Some(None)`,
/// value → `Some(Some(value))`. (Plain `Option<Option<T>>` collapses the first
/// two cases, so the double option needs an explicit helper.)
fn deserialize_double_option<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

/// Request shape of `PATCH /api/users/me`.
///
/// Omitted fields stay unchanged; `bio: null` / `avatarUrl: null` clear the
/// value explicitly.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProfileRequest {
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub username: Option<String>,
    /// `null` clears the bio; omitted keeps it.
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub bio: Option<Option<String>>,
    /// `null` clears the avatar; omitted keeps it.
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub avatar_url: Option<Option<String>>,
}

/// Direct-message policy (`user_settings.dm_policy`).
///
/// Persisted by C2, enforced by the chat feature (agent C1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum DmPolicy {
    Everyone,
    Friends,
    Nobody,
}

impl DmPolicy {
    /// SQLite representation (`CHECK` constraint values).
    pub fn as_str(&self) -> &'static str {
        match self {
            DmPolicy::Everyone => "everyone",
            DmPolicy::Friends => "friends",
            DmPolicy::Nobody => "nobody",
        }
    }

    /// Parses the stored value; unknown values fall back to `everyone`.
    pub fn from_str_or_default(value: &str) -> Self {
        match value {
            "friends" => DmPolicy::Friends,
            "nobody" => DmPolicy::Nobody,
            _ => DmPolicy::Everyone,
        }
    }
}

/// Response shape of `GET/PUT /api/users/me/settings`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserSettingsDto {
    pub private_account: bool,
    pub dm_policy: DmPolicy,
    pub allow_downloads: bool,
    pub notify_push: bool,
    pub notify_email: bool,
    pub notify_mentions: bool,
    pub autoplay_muted: bool,
}

/// Partial update of `PUT /api/users/me/settings` (omitted fields unchanged).
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettingsRequest {
    #[serde(default)]
    pub private_account: Option<bool>,
    #[serde(default)]
    pub dm_policy: Option<DmPolicy>,
    #[serde(default)]
    pub allow_downloads: Option<bool>,
    #[serde(default)]
    pub notify_push: Option<bool>,
    #[serde(default)]
    pub notify_email: Option<bool>,
    #[serde(default)]
    pub notify_mentions: Option<bool>,
    #[serde(default)]
    pub autoplay_muted: Option<bool>,
}

/// Upload mode of the avatar presign answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum AvatarUploadMode {
    /// No R2 configured: `uploadUrl` is the local backend PUT route.
    Local,
    /// R2 configured: `uploadUrl` is a presigned S3 PUT URL.
    Remote,
}

/// Request shape of `POST /api/users/me/avatar/presign`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AvatarPresignRequest {
    pub content_type: String,
    /// Declared upload size in bytes (validated against the 5 MB limit).
    pub file_size: i64,
}

/// Response shape of `POST /api/users/me/avatar/presign`.
///
/// The client uploads the file to `uploadUrl` and then calls
/// `PATCH /api/users/me { avatarUrl: publicUrl }`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct AvatarPresignResponse {
    pub mode: AvatarUploadMode,
    /// Presigned S3 PUT URL (remote) or relative local backend path (local).
    pub upload_url: Option<String>,
    pub key: String,
    pub public_url: String,
}

/// Request shape of `POST /api/users/me/password`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordRequest {
    pub current_password: String,
    pub new_password: String,
}

/// Optional body of `DELETE /api/users/me`.
///
/// Only password-based accounts must send a password; Google-only accounts
/// delete with an empty body.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeleteAccountRequest {
    #[serde(default)]
    pub password: Option<String>,
}

/// Request shape of `PUT /api/users/me/public-key` (wave 3, E2E).
///
/// The key is stored **verbatim** (after shape validation); the server never
/// derives, wraps or interprets it.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PutPublicKeyRequest {
    /// Raw ECDH P-256 public key, base64url (unpadded), 1–128 characters.
    pub public_key: String,
    /// Algorithm identifier; only `ecdh-p256` is accepted.
    pub alg: String,
}

/// Response shape of `GET /api/users/{id}/public-key` (wave 3, E2E).
///
/// A user without a published key answers with all fields `null` (200); an
/// unknown or soft-deleted id answers 404 like the other user lookups.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PublicKeyResponse {
    pub public_key: Option<String>,
    pub alg: Option<String>,
    pub updated_at: Option<i64>,
}

/// Query parameters of `GET /api/users/me/saved` and `.../liked`.
#[derive(Debug, Deserialize, IntoParams)]
pub struct VideoListQuery {
    /// Opaque cursor returned as `nextCursor` by the previous page.
    pub cursor: Option<String>,
    /// Page size, clamped to `1..=50` (default 20).
    pub limit: Option<i64>,
}

/// Response shape of `GET /api/users/me/saved` and `.../liked`
/// (`{ videos: FeedVideo[], nextCursor }`).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct VideoListResponse {
    pub videos: Vec<FeedVideo>,
    pub next_cursor: Option<String>,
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
            bio: Some("hello".to_string()),
            created_at: "2024-01-01T00:00:00Z".to_string(),
            videos_count: 5,
            followers_count: 10,
            following_count: 3,
            likes_count: 42,
            is_following: true,
            has_password: true,
        };

        let json = serde_json::to_string(&profile).unwrap();
        assert!(json.contains("\"id\":\"user-123\""));
        assert!(json.contains("\"username\":\"johndoe\""));
        assert!(json.contains("\"displayName\":\"John Doe\""));
        assert!(json.contains("\"email\":\"john@example.com\""));
        assert!(json.contains("\"avatarUrl\":\"https://example.com/avatar.jpg\""));
        assert!(json.contains("\"bio\":\"hello\""));
        assert!(json.contains("\"createdAt\":\"2024-01-01T00:00:00Z\""));
        assert!(json.contains("\"videosCount\":5"));
        assert!(json.contains("\"followersCount\":10"));
        assert!(json.contains("\"followingCount\":3"));
        assert!(json.contains("\"likesCount\":42"));
        assert!(json.contains("\"isFollowing\":true"));
        assert!(json.contains("\"hasPassword\":true"));
    }

    #[test]
    fn test_update_profile_request_double_option() {
        let omitted: UpdateProfileRequest = serde_json::from_str("{}").unwrap();
        assert!(
            omitted.bio.is_none(),
            "missing bio must keep the current value"
        );
        assert!(omitted.avatar_url.is_none());

        let cleared: UpdateProfileRequest =
            serde_json::from_str(r#"{"bio":null,"avatarUrl":null}"#).unwrap();
        assert_eq!(cleared.bio, Some(None), "explicit null must clear the bio");
        assert_eq!(cleared.avatar_url, Some(None));

        let set: UpdateProfileRequest =
            serde_json::from_str(r#"{"displayName":"New","bio":"hi"}"#).unwrap();
        assert_eq!(set.bio, Some(Some("hi".to_string())));
        assert_eq!(set.display_name.as_deref(), Some("New"));
    }

    #[test]
    fn test_dm_policy_roundtrip() {
        assert_eq!(
            serde_json::to_string(&DmPolicy::Friends).unwrap(),
            "\"friends\""
        );
        let parsed: DmPolicy = serde_json::from_str("\"nobody\"").unwrap();
        assert_eq!(parsed, DmPolicy::Nobody);
        assert!(serde_json::from_str::<DmPolicy>("\"everybody\"").is_err());
        assert_eq!(DmPolicy::from_str_or_default("friends").as_str(), "friends");
        assert_eq!(DmPolicy::from_str_or_default("bogus").as_str(), "everyone");
    }
}

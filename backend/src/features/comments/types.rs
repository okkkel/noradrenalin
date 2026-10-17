use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::features::content::types::VideoAuthor;

/// Maximum comment body length (characters, after trimming).
pub const MAX_COMMENT_CHARS: usize = 2000;

/// Default page size for the comment list.
pub const COMMENT_PAGE_DEFAULT: i64 = 20;

/// Hard upper bound for the comment list page size.
pub const COMMENT_PAGE_MAX: i64 = 50;

/// Maximum accepted comment image size in bytes (5 MB).
pub const MAX_IMAGE_BYTES: i64 = 5 * 1024 * 1024;

/// Presigned upload URL lifetime in seconds (mirrors the upload feature).
pub const IMAGE_PRESIGN_EXPIRES_SECS: u64 = 3600;

/// Image MIME whitelist for comment attachments.
pub const ALLOWED_IMAGE_CONTENT_TYPES: &[&str] = &["image/jpeg", "image/png", "image/webp"];

/// A single comment as returned by the list/create endpoints.
///
/// Frozen wire shape (see `CONTRACTS.md`):
/// `{ id, videoId, author, body, imageUrl?, likeCount, liked, createdAt,
/// parentId?, repliesCount? }`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CommentDto {
    pub id: String,
    pub video_id: String,
    pub author: VideoAuthor,
    pub body: String,
    pub image_url: Option<String>,
    pub like_count: i64,
    pub liked: bool,
    pub created_at: String,
    pub parent_id: Option<String>,
    /// Number of visible direct replies.
    pub replies_count: i64,
}

/// Response shape of `GET /api/videos/{id}/comments`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CommentListResponse {
    pub comments: Vec<CommentDto>,
    pub next_cursor: Option<String>,
}

/// Request shape of `POST /api/videos/{id}/comments`.
///
/// `imageObjectKey` must come from `POST /api/comments/images/presign`; it is
/// moderated synchronously before the comment is stored. The text body may be
/// empty when an image is attached (image-only comments); without text and
/// without an image the request is rejected with `400`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateCommentRequest {
    pub body: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub image_object_key: Option<String>,
}

/// Response shape of `POST /api/videos/{id}/comments`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateCommentResponse {
    pub comment: CommentDto,
    pub comment_count: i64,
}

/// Response shape of `POST/DELETE /api/comments/{id}/like`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CommentLikeResponse {
    pub like_count: i64,
    pub liked: bool,
}

/// Sort order for the comment list.
///
/// * `new` — newest first (`created_at DESC`), cursor is the timestamp.
/// * `top` — most liked first (`like_count DESC, created_at DESC`), cursor is
///   `"{likeCount}:{createdAt}"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum CommentSort {
    #[default]
    New,
    Top,
}

/// Query parameters of `GET /api/videos/{id}/comments`.
#[derive(Debug, Deserialize, IntoParams)]
pub struct ListCommentsQuery {
    /// Opaque cursor returned as `nextCursor` by the previous page.
    pub cursor: Option<String>,
    /// `new` (default) or `top`.
    pub sort: Option<CommentSort>,
    /// Page size, clamped to `1..=50` (default 20).
    pub limit: Option<i64>,
}

/// Request shape of `POST /api/comments/images/presign`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ImagePresignRequest {
    pub content_type: String,
    /// Declared upload size in bytes (validated against the image limit).
    pub size: i64,
}

/// Response shape of `POST /api/comments/images/presign`.
///
/// In local fallback mode (no R2 configured) `uploadUrl` is a relative
/// backend path handled by `PUT /api/comments/images/local/{key}`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ImagePresignResponse {
    pub object_key: String,
    pub upload_url: String,
    pub expires_in: u64,
}

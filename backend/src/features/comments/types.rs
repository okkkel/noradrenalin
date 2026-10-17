use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::core::types::MediaUploadMode;
use crate::features::content::types::VideoAuthor;

/// Maximum comment body length (characters, after trimming).
pub const MAX_COMMENT_CHARS: usize = 2000;

/// Default page size for the comment list.
pub const COMMENT_PAGE_DEFAULT: i64 = 20;

/// Hard upper bound for the comment list page size.
pub const COMMENT_PAGE_MAX: i64 = 50;

/// Maximum accepted comment image size in bytes (8 MB — same cap as banners).
pub const MAX_COMMENT_IMAGE_BYTES: i64 = 8 * 1024 * 1024;

/// Image MIME whitelist for comment attachments.
pub const ALLOWED_COMMENT_IMAGE_CONTENT_TYPES: &[&str] = &["image/jpeg", "image/png", "image/webp"];

/// A single comment as returned by the list/create endpoints.
///
/// Frozen wire shape (see `CONTRACTS.md`):
/// `{ id, videoId, author, body, imageUrl?, likeCount, liked, createdAt,
/// parentId?, repliesCount? }`.
///
/// `imageUrl` is `null` for text-only comments; the column exists since the
/// frozen wave-0 migration (`comments.image_url TEXT`).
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
/// `imageUrl` is the public URL returned by `POST /api/comment-images/presign`
/// after uploading the file (local-mode PUT or presigned R2 PUT). It is
/// validated exactly like `avatarUrl`: absolute `http(s)://` URL or relative
/// `/…` path, at most 512 characters.
///
/// **The text body may be empty when an image is attached** (image-only
/// comment); whitespace-only text without an image is rejected with `400`.
/// The field is accepted as `body` (canonical wire name of the comment DTO)
/// and as `content` (alias used by the comments frontend).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateCommentRequest {
    #[serde(alias = "content")]
    pub body: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub image_url: Option<String>,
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

/// Request shape of `POST /api/comment-images/presign`.
///
/// Same contract as the avatar/banner presign: declare content type + size
/// first, then PUT the file to `uploadUrl` and persist `publicUrl` as the
/// comment's `imageUrl`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CommentImagePresignRequest {
    pub content_type: String,
    /// Declared upload size in bytes (validated against the 8 MB limit).
    pub file_size: i64,
}

/// Response shape of `POST /api/comment-images/presign`.
///
/// In local fallback mode (no R2 configured) `uploadUrl` is the relative
/// backend path `PUT /api/comment-images/local/{key}`; in remote mode it is a
/// presigned S3 PUT URL.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CommentImagePresignResponse {
    pub mode: MediaUploadMode,
    /// Presigned S3 PUT URL (remote) or relative local backend path (local).
    pub upload_url: Option<String>,
    /// Object key minted by the backend (`comments/{userId}/{uuid}.{ext}`).
    pub key: String,
    /// Public URL to persist on the comment (`PATCH`-free: sent as `imageUrl`).
    pub public_url: String,
}

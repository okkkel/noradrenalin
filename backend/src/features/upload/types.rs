use crate::core::types::VideoVisibility;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// Request to initiate a multipart upload session.
#[derive(Deserialize, Debug, ToSchema)]
pub struct InitiateUploadRequest {
    /// Original filename of the video file.
    pub filename: String,
    /// MIME content type (e.g., "video/mp4").
    pub content_type: String,
    /// Total file size in bytes.
    pub file_size: u64,
}

/// A single presigned upload part URL returned by the initiate endpoint.
#[derive(Serialize, Debug, ToSchema)]
pub struct PresignedPart {
    /// Part number (1-based).
    pub part_number: i32,
    /// Pre-signed PUT URL for uploading this part.
    pub url: String,
}

/// Response from the initiate upload endpoint containing all presigned URLs.
#[derive(Serialize, Debug, ToSchema)]
pub struct InitiateUploadResponse {
    /// Unique session identifier for this upload.
    pub session_id: String,
    /// S3/R2 multipart upload ID.
    pub upload_id: String,
    /// Object key in the storage bucket.
    pub object_key: String,
    /// Size of each part in bytes (except potentially the last).
    pub part_size: u64,
    /// Total number of parts.
    pub part_count: i32,
    /// Presigned URLs for each part.
    pub parts: Vec<PresignedPart>,
    /// True when parts must be PUT to the backend (local fallback), false for direct R2.
    pub local_mode: bool,
}

/// A completed part reported by the client after uploading.
#[derive(Deserialize, Debug, ToSchema)]
pub struct CompletedPartPayload {
    /// Part number (1-based).
    pub part_number: i32,
    /// ETag returned by the storage backend.
    pub etag: String,
}

/// Request to complete a multipart upload and create the video record.
#[derive(Deserialize, Debug, ToSchema)]
pub struct CompleteUploadRequest {
    /// Session ID returned by the initiate endpoint.
    pub session_id: String,
    /// All uploaded parts with their ETags.
    pub parts: Vec<CompletedPartPayload>,
    /// Video title.
    pub title: String,
    /// Optional video description.
    pub description: Option<String>,
    /// Hashtags extracted from the description.
    pub hashtags: Vec<String>,
    /// Visibility setting (public/private).
    pub visibility: Option<VideoVisibility>,
    /// Whether comments are allowed.
    pub allow_comments: Option<bool>,
    /// Language code (e.g., "en", "de").
    pub language: Option<String>,
    /// Optional custom thumbnail object key.
    pub custom_thumbnail_key: Option<String>,
    /// Category of the video (e.g., "Pets", "Tech", "Food", etc.).
    pub category: Option<String>,
    /// Comma-separated tags for the video.
    pub tags: Option<String>,
}

/// Request to abort a multipart upload session.
#[derive(Deserialize, Debug, ToSchema)]
pub struct AbortUploadRequest {
    /// Session ID to abort.
    pub session_id: String,
}

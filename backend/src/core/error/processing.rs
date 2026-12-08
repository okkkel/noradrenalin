use thiserror::Error;

/// Domain errors occurring during video downloading, moderation, transcoding, or storage upload.
#[derive(Error, Debug)]
pub enum ProcessingError {
    #[error("Failed to download raw video from R2/S3: {0}")]
    DownloadFailed(String),

    #[error("FFmpeg execution error: {0}")]
    FfmpegError(String),

    #[cfg_attr(not(feature = "moderation"), allow(dead_code))]
    #[error("AI moderation error: {0}")]
    ModerationError(String),

    #[cfg_attr(not(feature = "moderation"), allow(dead_code))]
    #[error("AI moderation is unavailable: {0}")]
    ModerationUnavailable(String),

    #[cfg_attr(not(feature = "moderation"), allow(dead_code))]
    #[error(
        "Content flagged by safety filter: {reason} (violence score: {violence_score:.2}, nsfw score: {nsfw_score:.2})"
    )]
    ContentFlagged {
        reason: String,
        violence_score: f32,
        nsfw_score: f32,
    },

    #[error("Failed to upload processed assets to R2/S3: {0}")]
    UploadFailed(String),

    #[error("Video record not found: {0}")]
    NotFound(String),

    #[error("I/O error during video processing: {0}")]
    Io(#[from] std::io::Error),

    #[error("Database error during video processing: {0}")]
    Database(#[from] sqlx::Error),
}

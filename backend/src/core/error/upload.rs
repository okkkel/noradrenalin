use thiserror::Error;

#[derive(Error, Debug)]
pub enum UploadError {
    #[error("Failed to process upload metadata: {0}")]
    Serialization(#[from] serde_json::Error),

    #[error("Invalid upload payload: {0}")]
    InvalidPayload(String),

    #[error("Upload session not found")]
    SessionNotFound,

    #[error("Upload session expired or already finalized")]
    SessionInvalid,

    #[error("File size exceeds maximum limit of {0} MB")]
    FileTooLarge(u32),

    #[error("Unsupported content type: {0}")]
    InvalidContentType(String),

    #[error("Failed to enqueue video for processing")]
    QueueFull,

    #[error("Storage error: {0}")]
    Storage(String),
}

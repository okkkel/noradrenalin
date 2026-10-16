use axum::{
    BoxError, Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
use thiserror::Error;

use super::{
    auth::AuthError, processing::ProcessingError, storage::StorageError, upload::UploadError,
};

#[derive(Error, Debug)]
pub enum AppError {
    // --- Sub-Domain Errors ---
    #[error(transparent)]
    Auth(#[from] AuthError),

    #[error(transparent)]
    Storage(#[from] StorageError),

    #[error(transparent)]
    Processing(#[from] ProcessingError),

    // --- System & Infrastructure Errors ---
    #[error("Configuration error: {0}")]
    Config(#[from] config::ConfigError),

    #[error("Database error: {0}")]
    Database(#[from] sqlx::Error),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Resource not found: {0}")]
    NotFound(String),

    // --- Unexpected / Anyhow ---
    #[error("Internal server error: {0}")]
    Internal(#[from] anyhow::Error),

    // Add the upload error variant to the main AppError enum.
    #[error(transparent)]
    Upload(#[from] UploadError),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, error_message) = match &self {
            // --- 1. Client-Side HTTP Errors (4xx) ---
            AppError::Auth(AuthError::InvalidToken(err)) => {
                (StatusCode::UNAUTHORIZED, err.to_string())
            }
            AppError::Auth(AuthError::TokenExpired) => {
                (StatusCode::UNAUTHORIZED, "Token has expired".to_string())
            }
            AppError::Auth(AuthError::InvalidRefreshToken) => (
                StatusCode::UNAUTHORIZED,
                "Invalid or revoked refresh token".to_string(),
            ),
            AppError::Auth(AuthError::Forbidden) => {
                (StatusCode::FORBIDDEN, "Access denied".to_string())
            }
            AppError::Auth(AuthError::InvalidCredentials) => (
                StatusCode::UNAUTHORIZED,
                "Invalid email or password".to_string(),
            ),

            AppError::Upload(UploadError::InvalidPayload(msg)) => {
                (StatusCode::BAD_REQUEST, msg.clone())
            }
            AppError::Upload(UploadError::SessionNotFound) => (
                StatusCode::NOT_FOUND,
                "Upload session not found".to_string(),
            ),
            AppError::Upload(UploadError::SessionInvalid) => (
                StatusCode::CONFLICT,
                "Upload session expired or already finalized".to_string(),
            ),
            AppError::Upload(UploadError::FileTooLarge(max_mb)) => (
                StatusCode::PAYLOAD_TOO_LARGE,
                format!("File size exceeds maximum limit of {max_mb} MB"),
            ),
            AppError::Upload(UploadError::InvalidContentType(fmt)) => (
                StatusCode::BAD_REQUEST,
                format!("File type '{fmt}' is not supported"),
            ),
            AppError::Upload(UploadError::QueueFull) => (
                StatusCode::SERVICE_UNAVAILABLE,
                "Processing queue is full, try again later".to_string(),
            ),

            AppError::Storage(StorageError::FileTooLarge(max_mb)) => (
                StatusCode::PAYLOAD_TOO_LARGE,
                format!("File size exceeds maximum limit of {max_mb} MB"),
            ),
            AppError::Storage(StorageError::InvalidFileType(fmt)) => (
                StatusCode::BAD_REQUEST,
                format!("File type '{fmt}' is not supported"),
            ),

            AppError::Processing(ProcessingError::ContentFlagged { reason, .. }) => (
                StatusCode::UNPROCESSABLE_ENTITY,
                format!("Content rejected: {reason}"),
            ),
            AppError::Processing(ProcessingError::NotFound(message)) => {
                (StatusCode::NOT_FOUND, message.clone())
            }

            AppError::NotFound(message) => (StatusCode::NOT_FOUND, message.clone()),

            // --- 2. Technical / Server Errors (500) ---
            err => {
                tracing::error!("Internal server error: {:?}", err);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "An internal server error occurred".to_string(),
                )
            }
        };

        let body = Json(json!({ "error": error_message }));
        (status, body).into_response()
    }
}

// Timeout Middleware Handler
pub async fn handle_timeout_error(err: BoxError) -> (StatusCode, Json<serde_json::Value>) {
    if err.is::<tower::timeout::error::Elapsed>() {
        (
            StatusCode::REQUEST_TIMEOUT,
            Json(json!({ "error": "Request timed out after 300 seconds" })),
        )
    } else {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Unhandled middleware error: {err}") })),
        )
    }
}

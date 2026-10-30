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

    // --- 4xx: generic client errors ---
    #[error("Bad request: {0}")]
    BadRequest(String),

    #[error("Conflict: {0}")]
    Conflict(String),

    #[error("Unprocessable entity: {0}")]
    UnprocessableEntity(String),

    // --- Unexpected / Anyhow ---
    #[error("Internal server error: {0}")]
    Internal(#[from] anyhow::Error),

    // Add the upload error variant to the main AppError enum.
    #[error(transparent)]
    Upload(#[from] UploadError),
}

impl AppError {
    /// Stable, machine-readable error code returned in the JSON body next to
    /// the human-readable `error` message.
    ///
    /// These strings are part of the public API contract: clients may branch on
    /// them, so they must not change once released. Multiple variants can map to
    /// the same code (e.g. all 500-class failures use `internal_error`).
    pub fn code(&self) -> &'static str {
        match self {
            // --- 4xx: auth ---
            AppError::Auth(AuthError::InvalidToken(_)) => "invalid_token",
            AppError::Auth(AuthError::TokenExpired) => "token_expired",
            AppError::Auth(AuthError::InvalidRefreshToken) => "invalid_refresh_token",
            AppError::Auth(AuthError::Forbidden) => "forbidden",
            AppError::Auth(AuthError::InvalidCredentials) => "invalid_credentials",

            // --- 4xx: upload / storage ---
            AppError::Upload(UploadError::InvalidPayload(_)) => "invalid_payload",
            AppError::Upload(UploadError::SessionNotFound) => "not_found",
            AppError::Upload(UploadError::SessionInvalid) => "session_invalid",
            AppError::Upload(UploadError::FileTooLarge(_))
            | AppError::Storage(StorageError::FileTooLarge(_)) => "payload_too_large",
            AppError::Upload(UploadError::InvalidContentType(_))
            | AppError::Storage(StorageError::InvalidFileType(_)) => "unsupported_content_type",
            AppError::Upload(UploadError::QueueFull) => "queue_full",

            // --- 4xx: processing / generic ---
            AppError::Processing(ProcessingError::ContentFlagged { .. }) => "content_rejected",
            AppError::Processing(ProcessingError::NotFound(_)) => "not_found",
            AppError::NotFound(_) => "not_found",
            AppError::BadRequest(_) => "bad_request",
            AppError::Conflict(_) => "conflict",
            AppError::UnprocessableEntity(_) => "unprocessable_entity",
            // --- 5xx: never leak details, only the coarse code ---
            AppError::Auth(AuthError::SystemTime(_))
            | AppError::Upload(UploadError::Serialization(_))
            | AppError::Upload(UploadError::Storage(_))
            | AppError::Storage(StorageError::Io(_))
            | AppError::Processing(_)
            | AppError::Config(_)
            | AppError::Database(_)
            | AppError::Io(_)
            | AppError::Internal(_) => "internal_error",
        }
    }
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

            AppError::BadRequest(message) => (StatusCode::BAD_REQUEST, message.clone()),
            AppError::Conflict(message) => (StatusCode::CONFLICT, message.clone()),
            AppError::UnprocessableEntity(message) => {
                (StatusCode::UNPROCESSABLE_ENTITY, message.clone())
            }

            // --- 2. Technical / Server Errors (500) ---
            err => {
                tracing::error!("Internal server error: {:?}", err);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "An internal server error occurred".to_string(),
                )
            }
        };

        let code = self.code();
        let body = Json(json!({ "error": error_message, "code": code }));
        (status, body).into_response()
    }
}

// Timeout Middleware Handler
pub async fn handle_timeout_error(err: BoxError) -> (StatusCode, Json<serde_json::Value>) {
    if err.is::<tower::timeout::error::Elapsed>() {
        (
            StatusCode::REQUEST_TIMEOUT,
            Json(json!({
                "error": format!(
                    "Request timed out after {} seconds",
                    crate::core::middleware::REQUEST_TIMEOUT_SECS
                ),
                "code": "request_timeout",
            })),
        )
    } else {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({
                "error": format!("Unhandled middleware error: {err}"),
                "code": "internal_error",
            })),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    async fn body_of(error: AppError) -> (StatusCode, serde_json::Value) {
        let response = error.into_response();
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("error body");
        (
            status,
            serde_json::from_slice(&bytes).expect("valid JSON body"),
        )
    }

    #[tokio::test]
    async fn not_found_body_keeps_message_and_adds_code() {
        let (status, body) = body_of(AppError::NotFound("Video not found".to_string())).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["error"], "Video not found");
        assert_eq!(body["code"], "not_found");
    }

    #[tokio::test]
    async fn auth_errors_expose_specific_codes() {
        let (status, body) = body_of(AppError::Auth(AuthError::Forbidden)).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["code"], "forbidden");

        let (status, body) = body_of(AppError::Auth(AuthError::TokenExpired)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(body["code"], "token_expired");
    }

    #[tokio::test]
    async fn internal_errors_hide_details_and_expose_internal_error_code() {
        let (status, body) = body_of(AppError::Internal(anyhow::anyhow!(
            "database password leaked here"
        )))
        .await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(body["error"], "An internal server error occurred");
        assert_eq!(body["code"], "internal_error");
        assert!(!body.to_string().contains("password"));
    }
}

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::core::error::AppError;

/// Feature-local error type of the users feature (wave 2).
///
/// The shared `AppError` (Foundation territory) has no 409/422 variants, so
/// the profile/settings/avatar endpoints map their outcomes here instead of
/// extending the frozen enum:
///
/// * [`UsersError::Validation`] → 422 (field validation on PATCH/settings)
/// * [`UsersError::BadRequest`] → 400 (e.g. password change on a Google-only account)
/// * [`UsersError::UsernameTaken`] → 409 (case-insensitive uniqueness)
/// * [`UsersError::InvalidContentType`] → 400, [`UsersError::FileTooLarge`] → 413
/// * [`UsersError::ModerationRejected`] → 422, frozen body `{"error":"image_rejected"}`
/// * [`UsersError::NotFound`] → 404
#[derive(Debug)]
pub enum UsersError {
    /// Field validation failed (422 Unprocessable Entity).
    Validation(String),
    /// Request is invalid for a reason other than field validation (400).
    BadRequest(String),
    /// Username already taken (case-insensitive, 409 Conflict).
    UsernameTaken,
    /// Uploaded avatar has an unsupported MIME type (400).
    InvalidContentType(String),
    /// Uploaded avatar exceeds the size limit (413).
    FileTooLarge(u32),
    /// Uploaded image was flagged by moderation (422, frozen contract body).
    ModerationRejected,
    /// Target resource does not exist (404).
    NotFound(String),
    /// Database failure (500).
    Database(sqlx::Error),
    /// Unexpected internal failure (500).
    Internal(anyhow::Error),
}

impl From<sqlx::Error> for UsersError {
    fn from(err: sqlx::Error) -> Self {
        // Backstop for the username uniqueness race: the explicit pre-check in
        // the service answers 409 in the common case, the UNIQUE index answers
        // through this mapping when two requests race.
        if let Some(database_error) = err.as_database_error() {
            if database_error.is_unique_violation() {
                return UsersError::UsernameTaken;
            }
        }
        UsersError::Database(err)
    }
}

impl From<anyhow::Error> for UsersError {
    fn from(err: anyhow::Error) -> Self {
        UsersError::Internal(err)
    }
}

impl From<std::io::Error> for UsersError {
    fn from(err: std::io::Error) -> Self {
        UsersError::Internal(anyhow::Error::from(err))
    }
}

impl From<AppError> for UsersError {
    fn from(err: AppError) -> Self {
        match err {
            AppError::Database(inner) => UsersError::Database(inner),
            AppError::NotFound(message) => UsersError::NotFound(message),
            other => UsersError::Internal(anyhow::anyhow!(other.to_string())),
        }
    }
}

impl IntoResponse for UsersError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            UsersError::Validation(message) => (StatusCode::UNPROCESSABLE_ENTITY, message),
            UsersError::BadRequest(message) => (StatusCode::BAD_REQUEST, message),
            UsersError::UsernameTaken => (
                StatusCode::CONFLICT,
                "Username is already taken".to_string(),
            ),
            UsersError::InvalidContentType(content_type) => (
                StatusCode::BAD_REQUEST,
                format!("File type '{content_type}' is not supported"),
            ),
            UsersError::FileTooLarge(max_mb) => (
                StatusCode::PAYLOAD_TOO_LARGE,
                format!("File size exceeds maximum limit of {max_mb} MB"),
            ),
            UsersError::ModerationRejected => (
                StatusCode::UNPROCESSABLE_ENTITY,
                crate::core::moderation::Verdict::REJECTION_CODE.to_string(),
            ),
            UsersError::NotFound(message) => (StatusCode::NOT_FOUND, message),
            UsersError::Database(error) => {
                tracing::error!(error = %error, "users feature database error");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "An internal server error occurred".to_string(),
                )
            }
            UsersError::Internal(error) => {
                tracing::error!(error = %error, "users feature internal error");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "An internal server error occurred".to_string(),
                )
            }
        };

        (status, Json(json!({ "error": message }))).into_response()
    }
}

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::core::error::AppError;
use crate::core::types::IMAGE_REJECTION_CODE;

/// Feature-local error type of the users feature.
///
/// Overlapping variants delegate to the shared [`AppError`] via [`UsersError::Api`].
/// Only the contract-frozen special cases remain here:
///
/// * [`UsersError::UsernameTaken`] → 409
/// * [`UsersError::InvalidContentType`] → 400
/// * [`UsersError::FileTooLarge`] → 413
/// * [`UsersError::ModerationRejected`] → 422, frozen body `{"error":"image_rejected"}`
#[derive(Debug)]
pub enum UsersError {
    /// Standard application error.
    Api(AppError),
    /// Username already taken (case-insensitive, 409 Conflict).
    UsernameTaken,
    /// Uploaded avatar/banner has an unsupported MIME type (400).
    InvalidContentType(String),
    /// Uploaded avatar/banner exceeds the size limit (413).
    FileTooLarge(u32),
    /// Uploaded image was flagged by moderation (422, frozen contract body).
    #[cfg_attr(not(feature = "moderation"), allow(dead_code))]
    ModerationRejected,
}

impl From<AppError> for UsersError {
    fn from(value: AppError) -> Self {
        Self::Api(value)
    }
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
        UsersError::Api(AppError::from(err))
    }
}

impl From<anyhow::Error> for UsersError {
    fn from(err: anyhow::Error) -> Self {
        UsersError::Api(AppError::from(err))
    }
}

impl From<std::io::Error> for UsersError {
    fn from(err: std::io::Error) -> Self {
        UsersError::Api(AppError::from(err))
    }
}

impl std::fmt::Display for UsersError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Api(error) => write!(f, "{error}"),
            Self::UsernameTaken => write!(f, "Username is already taken"),
            Self::InvalidContentType(content_type) => {
                write!(f, "File type '{content_type}' is not supported")
            }
            Self::FileTooLarge(max_mb) => {
                write!(f, "File size exceeds maximum limit of {max_mb} MB")
            }
            Self::ModerationRejected => write!(f, "{IMAGE_REJECTION_CODE}"),
        }
    }
}

impl std::error::Error for UsersError {}

impl IntoResponse for UsersError {
    fn into_response(self) -> Response {
        match self {
            Self::Api(error) => error.into_response(),
            Self::UsernameTaken => (
                StatusCode::CONFLICT,
                Json(json!({ "error": "Username is already taken" })),
            )
                .into_response(),
            Self::InvalidContentType(content_type) => (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("File type '{content_type}' is not supported") })),
            )
                .into_response(),
            Self::FileTooLarge(max_mb) => (
                StatusCode::PAYLOAD_TOO_LARGE,
                Json(json!({ "error": format!("File size exceeds maximum limit of {max_mb} MB") })),
            )
                .into_response(),
            Self::ModerationRejected => (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({ "error": IMAGE_REJECTION_CODE })),
            )
                .into_response(),
        }
    }
}

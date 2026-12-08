use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::core::error::AppError;
use crate::core::types::IMAGE_REJECTION_CODE;

/// Error type for comment handlers.
///
/// Everything except image moderation maps onto the shared [`AppError`].
/// Image rejection needs the contract-frozen body `{ "error": "image_rejected" }`
/// with status 422 (nothing is persisted and the uploaded object is deleted),
/// which the generic error type cannot express.
#[derive(Debug)]
pub enum CommentError {
    /// Standard application error.
    Api(AppError),
    /// The uploaded comment image was rejected by moderation (fail closed).
    #[cfg_attr(not(feature = "moderation"), allow(dead_code))]
    ImageRejected,
}

impl From<AppError> for CommentError {
    fn from(value: AppError) -> Self {
        Self::Api(value)
    }
}

impl From<sqlx::Error> for CommentError {
    fn from(value: sqlx::Error) -> Self {
        Self::Api(AppError::from(value))
    }
}

impl From<std::io::Error> for CommentError {
    fn from(value: std::io::Error) -> Self {
        Self::Api(AppError::from(value))
    }
}

impl std::fmt::Display for CommentError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Api(error) => write!(f, "{error}"),
            Self::ImageRejected => write!(f, "Comment image rejected by moderation"),
        }
    }
}

impl std::error::Error for CommentError {}

impl IntoResponse for CommentError {
    fn into_response(self) -> Response {
        match self {
            Self::Api(error) => error.into_response(),
            Self::ImageRejected => (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({ "error": IMAGE_REJECTION_CODE })),
            )
                .into_response(),
        }
    }
}

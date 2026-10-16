use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
use thiserror::Error;

/// Domain errors of the social feature (follows, friends, user search).
///
/// Lives in `features/social/**` because `core::error::AppError` has no
/// `BadRequest`/`Forbidden`/`Conflict` variants and `core/**` is frozen.
/// The JSON body matches `AppError`'s shape (`{"error": "…"}`).
#[derive(Error, Debug)]
pub enum SocialError {
    #[error("{0}")]
    BadRequest(String),

    #[error("{0}")]
    Forbidden(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    Conflict(String),

    #[error(transparent)]
    Database(#[from] sqlx::Error),
}

impl IntoResponse for SocialError {
    fn into_response(self) -> Response {
        let (status, message) = match &self {
            SocialError::BadRequest(message) => (StatusCode::BAD_REQUEST, message.clone()),
            SocialError::Forbidden(message) => (StatusCode::FORBIDDEN, message.clone()),
            SocialError::NotFound(message) => (StatusCode::NOT_FOUND, message.clone()),
            SocialError::Conflict(message) => (StatusCode::CONFLICT, message.clone()),
            SocialError::Database(err) => {
                tracing::error!("Social feature database error: {:?}", err);
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "An internal server error occurred".to_string(),
                )
            }
        };

        (status, Json(json!({ "error": message }))).into_response()
    }
}

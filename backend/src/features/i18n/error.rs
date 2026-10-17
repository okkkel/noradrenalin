//! Feature-local error type of the i18n feature (wave 4, agent E1).
//!
//! Mirrors the `users` feature pattern: the shared `AppError` enum stays
//! untouched and the i18n endpoints map their outcomes here.
//!
//! * [`I18nError::Forbidden`] → 403 (admin endpoints without `role = 'admin'`)
//! * [`I18nError::BadRequest`] → 400 (upsert/activation validation)
//! * [`I18nError::NotFound`] → 404 (unknown/inactive language)
//! * [`I18nError::CatalogUnavailable`] → warn + continue at startup, 500 mid-request
//! * [`I18nError::Database`] → 500

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
use thiserror::Error;

#[derive(Error, Debug)]
pub enum I18nError {
    /// Caller is not an admin (403).
    #[error("Access denied")]
    Forbidden,
    /// Request validation failed (400).
    #[error("{0}")]
    BadRequest(String),
    /// Unknown or inactive language / resource (404).
    #[error("{0}")]
    NotFound(String),
    /// The catalog file is missing or malformed (startup warns and continues).
    #[error("i18n catalog unavailable: {0}")]
    CatalogUnavailable(String),
    /// Database failure (500).
    #[error("Database error: {0}")]
    Database(#[from] sqlx::Error),
}

impl IntoResponse for I18nError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            I18nError::Forbidden => (StatusCode::FORBIDDEN, "Access denied".to_string()),
            I18nError::BadRequest(message) => (StatusCode::BAD_REQUEST, message),
            I18nError::NotFound(message) => (StatusCode::NOT_FOUND, message),
            I18nError::CatalogUnavailable(message) => {
                tracing::error!(error = %message, "i18n catalog unavailable");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "i18n catalog is unavailable".to_string(),
                )
            }
            I18nError::Database(error) => {
                tracing::error!(error = %error, "i18n feature database error");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "An internal server error occurred".to_string(),
                )
            }
        };

        (status, Json(json!({ "error": message }))).into_response()
    }
}

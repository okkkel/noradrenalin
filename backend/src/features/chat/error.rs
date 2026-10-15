//! Errors of the chat endpoints (REST + WebSocket ticket).

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::json;

use super::types::ServerFrame;

/// HTTP-level errors of the chat REST/ticket endpoints.
#[derive(Debug)]
pub enum ChatError {
    BadRequest(String),
    Unauthorized(String),
    Forbidden(String),
    NotFound(String),
    Database(sqlx::Error),
}

impl From<sqlx::Error> for ChatError {
    fn from(err: sqlx::Error) -> Self {
        Self::Database(err)
    }
}

impl std::fmt::Display for ChatError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Database(err) => write!(f, "database error: {err}"),
            other => write!(f, "{}", other.message()),
        }
    }
}

impl ChatError {
    /// Stable WebSocket error code for this failure.
    pub const fn ws_code(&self) -> &'static str {
        match self {
            Self::BadRequest(_) => "bad_request",
            Self::Unauthorized(_) => "unauthorized",
            Self::Forbidden(_) => "forbidden",
            Self::NotFound(_) => "not_found",
            Self::Database(_) => "internal",
        }
    }

    /// Human readable message (database errors stay opaque).
    pub fn message(&self) -> &str {
        match self {
            Self::BadRequest(message)
            | Self::Unauthorized(message)
            | Self::Forbidden(message)
            | Self::NotFound(message) => message,
            Self::Database(_) => "An internal server error occurred",
        }
    }

    /// Converts the error into a WebSocket `error` frame.
    pub fn into_server_frame(self) -> ServerFrame {
        ServerFrame::error(self.ws_code(), self.message())
    }
}

impl IntoResponse for ChatError {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::NotFound(_) => StatusCode::NOT_FOUND,
            Self::Database(err) => {
                tracing::error!(error = %err, "Chat endpoint database error");
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        (status, Json(json!({ "error": self.message() }))).into_response()
    }
}

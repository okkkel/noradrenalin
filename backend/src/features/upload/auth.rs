//! Bearer-token extractor shared by the agent-C routers (upload jobs + chat).
//!
//! The frozen wave-0 route topology mounts `/api/uploads` and `/api/chat`
//! outside the globally JWT-protected route group, because `EventSource` and
//! `WebSocket` connections cannot send an `Authorization` header and must rely
//! on short-lived query tickets instead. REST endpoints in those routers
//! therefore validate the bearer token themselves via this extractor.
//!
//! Fast path: when a router is (also) mounted behind the global
//! `require_jwt` middleware, the user id is already present as an extension and
//! is reused without a second token validation.

use axum::Json;
use axum::extract::FromRequestParts;
use axum::http::StatusCode;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use axum::response::{IntoResponse, Response};
use serde_json::json;
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::security;
use crate::features::auth::repository as auth_repository;
use std::sync::Arc;

/// Authenticated user id extracted from the `Authorization: Bearer …` header.
#[derive(Debug, Clone, Copy)]
pub struct AuthedUser(pub Uuid);

impl FromRequestParts<()> for AuthedUser {
    type Rejection = Response;

    async fn from_request_parts(parts: &mut Parts, _state: &()) -> Result<Self, Self::Rejection> {
        // Shared state travels as an extension (Extension<Arc<AppState>> layer).
        let Some(state) = parts.extensions.get::<Arc<AppState>>().cloned() else {
            return Err((
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Application state unavailable" })),
            )
                .into_response());
        };

        // Fast path: global `require_jwt` middleware already validated the token.
        if let Some(user_id) = parts.extensions.get::<Uuid>() {
            return Ok(Self(*user_id));
        }

        let unauthorized = |message: &str| {
            (StatusCode::UNAUTHORIZED, Json(json!({ "error": message }))).into_response()
        };

        let Some(header) = parts.headers.get(AUTHORIZATION) else {
            return Err(unauthorized("Missing Authorization header"));
        };
        let Ok(header) = header.to_str() else {
            return Err(unauthorized("Invalid Authorization header"));
        };
        let Some(token) = header.strip_prefix("Bearer ") else {
            return Err(unauthorized("Authorization header must use Bearer token"));
        };

        let claims = match security::validate_access_token(token, &state.config) {
            Ok(claims) => claims,
            Err(err) => {
                tracing::warn!(error = %err, "JWT validation failed");
                return Err(unauthorized("Invalid or expired access token"));
            }
        };

        let Ok(user_id) = Uuid::parse_str(&claims.sub) else {
            tracing::warn!("Invalid user ID format in token subject");
            return Err(unauthorized("Invalid user ID in access token"));
        };

        let user = match auth_repository::find_user_by_id(&state.db, &user_id.to_string()).await {
            Ok(Some(user)) => user,
            Ok(None) => {
                tracing::warn!(user_id = %user_id, "Authenticated user no longer exists");
                return Err(unauthorized("User account no longer exists"));
            }
            Err(error) => {
                tracing::error!(user_id = %user_id, error = %error, "Failed to load authenticated user");
                return Err((
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Authentication service unavailable" })),
                )
                    .into_response());
            }
        };

        if user.is_banned {
            tracing::warn!(user_id = %user_id, "Banned user attempted access");
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({ "error": "User account is banned" })),
            )
                .into_response());
        }

        Ok(Self(user_id))
    }
}

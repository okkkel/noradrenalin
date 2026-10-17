use axum::error_handling::HandleErrorLayer;
use axum::{
    Json, Router,
    extract::Extension,
    http::{HeaderValue, Method, Request, StatusCode, header::AUTHORIZATION},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde_json::json;
use std::time::Duration;
use tower::{ServiceBuilder, timeout::TimeoutLayer};
use tower_http::LatencyUnit;
use tower_http::cors::CorsLayer;
use tower_http::trace::{DefaultOnResponse, TraceLayer};
// Import custom handler from error.rs
use crate::core::error::handle_timeout_error;
use crate::core::{config::AppState, security};
use crate::features::auth::repository;
use uuid::Uuid;

/// JWT gate for all protected routes.
///
/// Reads the shared `AppState` from the request extensions; an outer
/// `Extension` layer (see `main.rs` / `core/router.rs` tests) inserts it so
/// that `build_app_router()` itself can stay state-free (axum 0.8 no longer
/// derives the router state into `middleware::from_fn`).
pub async fn require_jwt(
    Extension(state): Extension<std::sync::Arc<AppState>>,
    mut request: Request<axum::body::Body>,
    next: Next,
) -> Response {
    let unauthorized = |message: &str| {
        (StatusCode::UNAUTHORIZED, Json(json!({ "error": message }))).into_response()
    };

    tracing::debug!("JWT middleware: Validating Authorization header");

    let Some(header) = request.headers().get(AUTHORIZATION) else {
        tracing::warn!("JWT middleware: Missing Authorization header");
        return unauthorized("Missing Authorization header");
    };
    let Ok(header) = header.to_str() else {
        tracing::warn!("JWT middleware: Invalid Authorization header (not valid UTF-8)");
        return unauthorized("Invalid Authorization header");
    };
    let Some(token) = header.strip_prefix("Bearer ") else {
        tracing::warn!("JWT middleware: Authorization header missing Bearer prefix");
        return unauthorized("Authorization header must use Bearer token");
    };

    let claims = match security::validate_access_token(token, &state.config) {
        Ok(claims) => {
            tracing::debug!(user_id = %claims.sub, "JWT middleware: Token validation successful");
            claims
        }
        Err(e) => {
            tracing::warn!(error = %e, "JWT middleware: Token validation failed");
            return unauthorized("Invalid or expired access token");
        }
    };
    let Ok(user_id) = Uuid::parse_str(&claims.sub) else {
        tracing::warn!("JWT middleware: Invalid user ID format in token subject");
        return unauthorized("Invalid user ID in access token");
    };

    let user = match repository::find_user_by_id(&state.db, &user_id.to_string()).await {
        Ok(Some(user)) => {
            tracing::debug!(user_id = %user_id, "JWT middleware: User found and active");
            user
        }
        Ok(None) => {
            tracing::warn!(user_id = %user_id, "JWT middleware: User account no longer exists");
            return unauthorized("User account no longer exists");
        }
        Err(error) => {
            tracing::error!(user_id = %user_id, error = %error, "JWT middleware: Failed to load authenticated user");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Authentication service unavailable" })),
            )
                .into_response();
        }
    };

    if user.is_banned {
        tracing::warn!(user_id = %user_id, "JWT middleware: Banned user attempted access");
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "User account is banned" })),
        )
            .into_response();
    }

    // Wave-2 soft delete: a still-valid access token must not keep a deleted
    // account alive, so the middleware rejects it here (login/refresh are
    // rejected separately in the auth service).
    let user_id_string = user_id.to_string();
    let deleted = match sqlx::query_scalar!(
        r#"SELECT EXISTS(SELECT 1 FROM users WHERE id = ? AND deleted_at IS NOT NULL) AS "deleted!: bool""#,
        user_id_string
    )
    .fetch_one(&state.db)
    .await
    {
        Ok(deleted) => deleted,
        Err(error) => {
            tracing::error!(user_id = %user_id, error = %error, "JWT middleware: Failed to check soft-delete state");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Authentication service unavailable" })),
            )
                .into_response();
        }
    };

    if deleted {
        tracing::warn!(user_id = %user_id, "JWT middleware: Deleted account attempted access");
        return unauthorized("Account deleted");
    }

    request.extensions_mut().insert(user_id);
    next.run(request).await
}

pub fn apply_middleware(router: Router) -> Router {
    router.layer(cors_layer()).layer(
        ServiceBuilder::new()
            .layer(
                TraceLayer::new_for_http()
                    // Log only the path: query strings may carry SSE/WS tickets.
                    .make_span_with(|request: &Request<axum::body::Body>| {
                        tracing::info_span!(
                            "request",
                            method = %request.method(),
                            uri = %request.uri().path(),
                            version = ?request.version(),
                        )
                    })
                    .on_response(
                        DefaultOnResponse::new()
                            .level(tracing::Level::INFO)
                            .latency_unit(LatencyUnit::Millis),
                    ),
            )
            // Directly pass the outsourced handler function
            .layer(HandleErrorLayer::new(handle_timeout_error))
            // Uploads of large video parts need more than 30s locally.
            .layer(TimeoutLayer::new(Duration::from_secs(300))),
    )
}

pub fn cors_layer() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(HeaderValue::from_static("http://localhost:5173"))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            AUTHORIZATION,
            axum::http::header::CONTENT_TYPE,
            axum::http::header::ACCEPT,
        ])
        .allow_credentials(true)
}

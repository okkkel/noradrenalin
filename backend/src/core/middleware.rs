use axum::error_handling::HandleErrorLayer;
use axum::{
    Json, Router,
    extract::Extension,
    http::{
        HeaderValue, Method, Request, StatusCode,
        header::{
            ACCEPT, ACCEPT_RANGES, AUTHORIZATION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE,
            RANGE,
        },
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde_json::json;
use std::time::Duration;
use tower::{ServiceBuilder, timeout::TimeoutLayer};
use tower_http::LatencyUnit;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::{DefaultOnResponse, TraceLayer};
// Import custom handler from error.rs
use crate::core::config::Config;
use crate::core::error::handle_timeout_error;
use crate::core::{config::AppState, security};
use crate::features::auth::repository;
use uuid::Uuid;

/// Global per-request timeout applied by [`apply_middleware`].
///
/// Also used by [`crate::core::error::handle_timeout_error`] so the timeout
/// response message cannot drift from the configured value. Kept generous
/// because uploads of large video parts need more than 30s locally.
pub const REQUEST_TIMEOUT_SECS: u64 = 300;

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
        (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": message, "code": "unauthorized" })),
        )
            .into_response()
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
                Json(json!({
                    "error": "Authentication service unavailable",
                    "code": "internal_error",
                })),
            )
                .into_response();
        }
    };

    if user.is_banned {
        tracing::warn!(user_id = %user_id, "JWT middleware: Banned user attempted access");
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "User account is banned", "code": "forbidden" })),
        )
            .into_response();
    }

    // Wave-2 soft delete: a still-valid access token must not keep a deleted
    // account alive. `find_user_by_id` already loads `deleted_at`, so no
    // second query is needed here (login/refresh are rejected separately in
    // the auth service).
    if user.deleted_at.is_some() {
        tracing::warn!(user_id = %user_id, "JWT middleware: Deleted account attempted access");
        return unauthorized("Account deleted");
    }

    request.extensions_mut().insert(user_id);
    next.run(request).await
}

pub fn apply_middleware(router: Router, config: &Config) -> Router {
    router.layer(cors_layer(config)).layer(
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
            .layer(TimeoutLayer::new(Duration::from_secs(REQUEST_TIMEOUT_SECS))),
    )
}

pub fn cors_layer(config: &Config) -> CorsLayer {
    // Localhost origins are a development convenience: only honour them when
    // cookies are not required to be Secure (i.e. not a production deployment).
    cors_layer_with_extra_origins(config.extra_cors_origins(), !config.cookie_secure)
}

/// Builds the CORS layer with (optionally) local dev origins plus exact extra
/// origins (from `CORS_ALLOWED_ORIGINS`). Invalid configured values are skipped
/// instead of panicking.
///
/// `allow_local_dev` gates the any-port localhost predicate so production
/// deployments (cookie_secure) never mirror localhost origins with credentials.
fn cors_layer_with_extra_origins<I, S>(extra_origins: I, allow_local_dev: bool) -> CorsLayer
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let extra_origins: Vec<HeaderValue> = extra_origins
        .into_iter()
        .filter_map(|origin| origin.as_ref().parse::<HeaderValue>().ok())
        .collect();

    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(
            move |origin: &HeaderValue, _parts: &axum::http::request::Parts| {
                extra_origins.iter().any(|allowed| allowed == origin)
                    || (allow_local_dev && is_local_dev_origin(origin))
            },
        ))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([AUTHORIZATION, CONTENT_TYPE, ACCEPT, RANGE])
        .expose_headers([CONTENT_LENGTH, CONTENT_RANGE, ACCEPT_RANGES])
        .allow_credentials(true)
}

/// Matches `http(s)://localhost:<port>`, `http(s)://127.0.0.1:<port>` and
/// `http(s)://[::1]:<port>` for any valid port.
///
/// Only the exact local host names are accepted: lookalikes such as
/// `localhost.evil.example` or non-UTF-8 header values are rejected. The
/// requested origin is never mirrored back unless it matched.
fn is_local_dev_origin(origin: &HeaderValue) -> bool {
    let Ok(origin) = origin.to_str() else {
        return false;
    };
    let Some(rest) = origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
    else {
        return false;
    };

    let port = if let Some(rest) = rest.strip_prefix("[::1]") {
        rest
    } else if let Some(rest) = rest.strip_prefix("127.0.0.1") {
        rest
    } else if let Some(rest) = rest.strip_prefix("localhost") {
        rest
    } else {
        return false;
    };

    let Some(port) = port.strip_prefix(':') else {
        return false;
    };
    !port.is_empty()
        && port.bytes().all(|byte| byte.is_ascii_digit())
        && port.parse::<u16>().is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::header::{
            ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS,
            ACCESS_CONTROL_ALLOW_ORIGIN, ACCESS_CONTROL_EXPOSE_HEADERS,
            ACCESS_CONTROL_REQUEST_HEADERS, ACCESS_CONTROL_REQUEST_METHOD, ORIGIN,
        },
        routing::get,
    };
    use tower::ServiceExt;

    fn test_app() -> Router {
        cors_app(cors_layer_with_extra_origins(Vec::<String>::new(), true))
    }

    fn cors_app(layer: CorsLayer) -> Router {
        Router::new()
            .route("/", get(|| async { "ok" }))
            .layer(layer)
    }

    fn origin_request(origin: &str) -> Request<Body> {
        Request::builder()
            .uri("/")
            .header(ORIGIN, origin)
            .body(Body::empty())
            .unwrap()
    }

    fn header<'a>(response: &'a Response, name: axum::http::HeaderName) -> Option<&'a str> {
        response
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
    }

    async fn response_for(app: &Router, request: Request<Body>) -> Response {
        app.clone().oneshot(request).await.expect("router responds")
    }

    #[tokio::test]
    async fn local_dev_origins_with_any_port_are_allowed() {
        let app = test_app();
        for origin in [
            "http://localhost:5173",
            "http://localhost:5174",
            "http://127.0.0.1:5173",
            "http://127.0.0.1:4173",
            "http://[::1]:5173",
            "https://localhost:8443",
            "https://127.0.0.1:3000",
            "https://[::1]:3000",
        ] {
            let response = response_for(&app, origin_request(origin)).await;
            assert_eq!(
                header(&response, ACCESS_CONTROL_ALLOW_ORIGIN),
                Some(origin),
                "origin {origin} should be allowed"
            );
        }
    }

    #[tokio::test]
    async fn foreign_origins_are_not_allowed() {
        let app = test_app();
        for origin in [
            "https://evil.example",
            "http://localhost.evil.example:5173",
            "http://127.0.0.1.evil.example:5173",
            "http://[::1].evil.example:5173",
            "http://localhost:5173.evil.example",
            "http://localhost",
            "null",
        ] {
            let response = response_for(&app, origin_request(origin)).await;
            assert!(
                response
                    .headers()
                    .get(ACCESS_CONTROL_ALLOW_ORIGIN)
                    .is_none(),
                "origin {origin} must not be allowed"
            );
        }
    }

    #[tokio::test]
    async fn non_utf8_origin_is_rejected_without_panicking() {
        let app = test_app();
        let origin = HeaderValue::from_bytes(b"http://localhost:5173\xff").unwrap();
        let request = Request::builder()
            .uri("/")
            .header(ORIGIN, origin)
            .body(Body::empty())
            .unwrap();
        let response = response_for(&app, request).await;
        assert!(
            response
                .headers()
                .get(ACCESS_CONTROL_ALLOW_ORIGIN)
                .is_none()
        );
    }

    #[tokio::test]
    async fn configured_origins_are_allowed_exactly() {
        let app = cors_app(cors_layer_with_extra_origins(
            ["https://app.example", "https://second.example"],
            true,
        ));

        let response = response_for(&app, origin_request("https://app.example")).await;
        assert_eq!(
            header(&response, ACCESS_CONTROL_ALLOW_ORIGIN),
            Some("https://app.example")
        );

        let response = response_for(&app, origin_request("https://app.example.evil")).await;
        assert!(
            response
                .headers()
                .get(ACCESS_CONTROL_ALLOW_ORIGIN)
                .is_none()
        );
    }

    #[tokio::test]
    async fn invalid_configured_origin_does_not_panic() {
        let _ = cors_layer_with_extra_origins(["not a valid header value\n"], true);
    }

    #[tokio::test]
    async fn preflight_allows_range_and_authorization() {
        let response = response_for(
            &test_app(),
            Request::builder()
                .method(Method::OPTIONS)
                .uri("/")
                .header(ORIGIN, "http://localhost:5174")
                .header(ACCESS_CONTROL_REQUEST_METHOD, "GET")
                .header(ACCESS_CONTROL_REQUEST_HEADERS, "range, authorization")
                .body(Body::empty())
                .unwrap(),
        )
        .await;

        assert!(response.status().is_success());
        assert_eq!(
            header(&response, ACCESS_CONTROL_ALLOW_ORIGIN),
            Some("http://localhost:5174")
        );
        let allowed_methods = header(&response, ACCESS_CONTROL_ALLOW_METHODS)
            .expect("preflight lists allowed methods")
            .to_ascii_uppercase();
        assert!(allowed_methods.contains("GET"), "{allowed_methods}");

        let allowed_headers = header(&response, ACCESS_CONTROL_ALLOW_HEADERS)
            .expect("preflight lists allowed headers")
            .to_ascii_lowercase();
        assert!(allowed_headers.contains("range"), "{allowed_headers}");
        assert!(
            allowed_headers.contains("authorization"),
            "{allowed_headers}"
        );
    }

    #[tokio::test]
    async fn media_response_headers_are_exposed() {
        let response = response_for(&test_app(), origin_request("http://localhost:5173")).await;
        let exposed = header(&response, ACCESS_CONTROL_EXPOSE_HEADERS)
            .expect("media headers are exposed")
            .to_ascii_lowercase();
        for name in ["content-length", "content-range", "accept-ranges"] {
            assert!(exposed.contains(name), "{name} missing in {exposed}");
        }
    }
}

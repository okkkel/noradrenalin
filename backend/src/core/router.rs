use axum::Extension;
use axum::Router;

use axum::http::StatusCode;
use axum::middleware::from_fn;
use axum::response::IntoResponse;
use axum::routing::get;
use std::sync::Arc;
#[cfg(feature = "swagger")]
use utoipa::OpenApi;
#[cfg(feature = "swagger")]
use utoipa_swagger_ui::SwaggerUi;

use crate::core::config::AppState;
use crate::core::middleware::require_jwt;
#[cfg(feature = "swagger")]
use crate::core::openapi::ApiDoc;

/// Builds the application router without state (pure wiring).
///
/// Frozen wave-0 route topology — feature agents only fill their own
/// `features/*/routes.rs`. This function is orchestrated centrally:
///
/// | Mount           | Module(s)                             |
/// |-----------------|---------------------------------------|
/// | `/api/auth`     | auth (public)                         |
/// | `/health`       | public health probe (no JWT)          |
/// | `/api`          | social + comments                     |
/// | `/api/videos`   | upload + interactions                 |
/// | `/api/feed`     | content                               |
/// | `/api/uploads`  | upload jobs (status/SSE)              |
/// | `/api/chat`     | chat                                  |
/// | `/api/i18n`     | i18n (public bundle + admin edits)    |
/// | `/api/telemetry`| telemetry                             |
/// | `/api/users`    | users                                 |
/// Public health probe: verifies the database is reachable.
async fn health_check(Extension(state): Extension<Arc<AppState>>) -> impl IntoResponse {
    match sqlx::query_scalar!("SELECT 1").fetch_one(&state.db).await {
        Ok(_) => (StatusCode::OK, "OK"),
        Err(_) => (StatusCode::SERVICE_UNAVAILABLE, "DB unavailable"),
    }
}

pub fn build_app_router() -> Router {
    // Public routes: reachable without a JWT (login flow + health probe).
    //
    // `/api/uploads` and `/api/chat` are mounted publicly by design: their REST
    // endpoints validate the bearer token themselves via `AuthedUser` (the SSE /
    // WebSocket sibling routes are authenticated by short-lived query tickets
    // only, because `EventSource`/`WebSocket` cannot send an `Authorization`
    // header). See CONTRACTS.md §6 and `features/upload/auth.rs`.
    // `GET /api/videos/{id}` is public for share deep links (agent-B brief).
    let public_routes = Router::new()
        .nest("/api/auth", crate::features::auth::router())
        .route("/health", get(health_check))
        .nest(
            "/api/videos",
            crate::features::interactions::public_router(),
        )
        .nest("/api/uploads", crate::features::upload::jobs_router())
        .nest("/api/chat", crate::features::chat::router())
        .nest("/api/i18n", crate::features::i18n::public_router())
        .nest("/api/visits", crate::features::analytics::public_router());

    // Everything below requires a valid access token.
    let protected_routes = Router::new()
        .nest(
            "/api",
            crate::features::social::router().merge(crate::features::comments::router()),
        )
        .nest(
            "/api/videos",
            crate::features::upload::router().merge(crate::features::interactions::router()),
        )
        .nest("/api/feed", crate::features::content::router())
        .nest("/api/i18n", crate::features::i18n::admin_router())
        .nest("/api/admin", crate::features::analytics::admin_router())
        .nest(
            "/api/notifications",
            crate::features::notifications::router(),
        )
        .nest("/api/telemetry", crate::features::telemetry::router())
        .nest("/api/users", crate::features::users::router());

    #[cfg(feature = "swagger")]
    let protected_routes = protected_routes
        .merge(SwaggerUi::new("/swagger-ui").url("/api-docs/openapi.json", ApiDoc::openapi()));

    let protected_routes = protected_routes
        // `route_layer` (not `layer`): unknown paths under /api stay 404 instead of
        // running the auth middleware for the fallback.
        .route_layer(from_fn(require_jwt));

    public_routes.merge(protected_routes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::config::Config;
    use crate::core::storage::R2Client;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use std::path::PathBuf;
    use std::sync::Arc;
    use tower::ServiceExt;

    fn test_config() -> Config {
        Config {
            host: "0.0.0.0".to_string(),
            port: 8000,
            database_url: "sqlite::memory:".to_string(),
            jwt_secret: "test-secret".to_string(),
            base_dir: PathBuf::from("/tmp"),
            storage_dir: PathBuf::from("/tmp/storage"),
            upload_dir: PathBuf::from("/tmp/uploads"),
            max_file_size_mb: 50,
            storage_quota_mb: 0,
            upload_rate_limit_per_minute: 0,
            upload_daily_limit_per_user: 0,
            upload_session_ttl_minutes: 60,
            telemetry_retention_days: 30,
            video_score_recompute_interval_secs: 300,
            google_client_id: "test-client-id".to_string(),
            jwt_access_expiration_minutes: 15,
            jwt_refresh_expiration_days: 30,
            cookie_secure: false,
            admin_email: None,
            admin_password: None,
            admin_login_enabled: false,
            r2_account_id: None,
            r2_access_key_id: None,
            r2_secret_access_key: None,
            r2_bucket_name: "test-bucket".to_string(),
            r2_endpoint_url: None,
            r2_public_url_prefix: "https://cdn.test".to_string(),
            local_media_base_url: "http://localhost:8000/media".to_string(),
            moderation_nsfw_model_path: None,
            moderation_violence_model_path: None,
            moderation_nsfw_threshold: 0.6,
            moderation_violence_threshold: 0.6,
            moderation_allow_fallback: true,
            feed_w_like: 1.0,
            feed_w_watch: 1.5,
            feed_w_share: 2.0,
            follow_boost: 0.75,
            public_app_url: None,
            cors_allowed_origins: String::new(),
            sse_keepalive_secs: 15,
            ticket_secret: None,
            i18n_catalog_path: PathBuf::new(),
        }
    }

    async fn test_app_with(config: Config) -> Router {
        let state = AppState {
            db: sqlx::SqlitePool::connect_lazy("sqlite::memory:").expect("lazy in-memory pool"),
            config: config.clone(),
            google_client: google_oauth::AsyncClient::new("test-client-id"),
            r2_client: Arc::new(R2Client::new(&config).await),
            processing_queue: tokio::sync::mpsc::channel(1).0,
            job_events: tokio::sync::broadcast::channel(1).0,
            chat_hub: Arc::new(crate::features::chat::ChatHub::new()),
            #[cfg(feature = "moderation")]
            moderator: None,
            #[cfg(feature = "moderation")]
            video_moderator: None,
        };
        build_app_router().layer(axum::Extension(Arc::new(state.clone())))
    }

    async fn test_app() -> Router {
        test_app_with(test_config()).await
    }

    fn admin_login_request() -> Request<Body> {
        Request::builder()
            .method("POST")
            .uri("/api/auth/admin/login")
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"email":"admin@example.com","password":"password"}"#,
            ))
            .unwrap()
    }

    async fn get_status(app: &Router, uri: &str) -> StatusCode {
        app.clone()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .expect("router responds")
            .status()
    }

    /// `/health` must stay reachable without a token.
    #[tokio::test]
    async fn test_health_is_public() {
        let app = test_app().await;
        assert_eq!(get_status(&app, "/health").await, StatusCode::OK);
    }

    /// A real protected route without a token must be rejected by the JWT layer.
    #[tokio::test]
    async fn test_protected_route_requires_jwt() {
        let app = test_app().await;
        assert_eq!(
            get_status(&app, "/api/users/me").await,
            StatusCode::UNAUTHORIZED
        );
    }

    /// Building the router must not panic (guards against `matchit` conflicts
    /// as agents fill in their route modules) and one sample path per frozen
    /// mount must be dispatchable.
    ///
    /// Wave-0 stub routers yielded 404 here. With the wave-1 routers implemented
    /// (upload/chat ticket routers mounted publicly, everything else behind
    /// `require_jwt`), the sample paths hit auth/ticket checks and answer 401 —
    /// or 405 on method mismatch — without credentials. The assertion tolerates
    /// these dispatch-level statuses; the invariant under test is "no panic/no
    /// route conflict", not a specific code.
    #[tokio::test]
    async fn test_route_topology_has_no_conflicts() {
        let app = test_app().await;

        for uri in [
            "/api/friends",                                           // social
            "/api/comments/some-id",                                  // comments
            "/api/videos/00000000-0000-0000-0000-000000000000/stats", // interactions
            "/api/uploads/some-id/events",                            // upload jobs
            "/api/chat/conversations",                                // chat
            "/api/notifications",                                     // notifications
            "/api/notifications/unread-count",                        // notifications
        ] {
            let status = get_status(&app, uri).await;
            assert!(
                matches!(
                    status,
                    StatusCode::NOT_FOUND
                        | StatusCode::UNAUTHORIZED
                        | StatusCode::METHOD_NOT_ALLOWED
                ),
                "unexpected status {status} for {uri}"
            );
        }

        // A path below a filled mount that matches no route stays 404.
        assert_eq!(
            get_status(&app, "/api/feed/unknown-subpath").await,
            StatusCode::NOT_FOUND
        );
    }

    /// Password-based admin login (spec deviation F12-1) is opt-in: with the
    /// default config the endpoint is hidden as 404, even for well-formed
    /// requests.
    #[tokio::test]
    async fn test_admin_login_hidden_when_disabled() {
        let app = test_app().await;
        let status = app
            .clone()
            .oneshot(admin_login_request())
            .await
            .expect("router responds")
            .status();
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    /// With `admin_login_enabled`, the guard no longer blocks and the request
    /// reaches the auth service (which fails on the empty test DB — the
    /// invariant under test is "not hidden", i.e. not 404).
    #[tokio::test]
    async fn test_admin_login_reachable_when_enabled() {
        let mut config = test_config();
        config.admin_login_enabled = true;
        let app = test_app_with(config).await;
        let status = app
            .clone()
            .oneshot(admin_login_request())
            .await
            .expect("router responds")
            .status();
        assert_ne!(status, StatusCode::NOT_FOUND);
    }
}

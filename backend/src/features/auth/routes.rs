use crate::features::auth::handler::{admin_login, google_login, logout, refresh_token};
use axum::Router;
use axum::routing::post;
use tower_governor::GovernorLayer;
use tower_governor::governor::GovernorConfigBuilder;
use tower_governor::key_extractor::GlobalKeyExtractor;

/// Sub-Router for the /api/auth module
pub fn router() -> Router {
    // Per-IP rate limiting for the auth endpoints (login/refresh) to
    // mitigate brute-force and credential-stuffing. 20 requests / minute.
    let governor_conf = GovernorConfigBuilder::default()
        .per_second(20)
        .burst_size(20)
        .key_extractor(GlobalKeyExtractor)
        .finish()
        .expect("valid governor config");

    Router::new()
        .route("/google", post(google_login))
        .route("/admin/login", post(admin_login))
        .route("/refresh", post(refresh_token))
        .route("/logout", post(logout))
        .layer(GovernorLayer::new(governor_conf))
}

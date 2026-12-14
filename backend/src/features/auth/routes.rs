use crate::features::auth::handler::{admin_login, google_login, logout, refresh_token};
use axum::Router;
use axum::routing::post;
use tower_governor::GovernorLayer;
use tower_governor::governor::GovernorConfigBuilder;

use crate::core::net::ClientIpKeyExtractor;

/// Sub-Router for the /api/auth module
pub fn router() -> Router {
    // Per-IP rate limiting for the auth endpoints (login/refresh) to
    // mitigate brute-force and credential-stuffing: burst of 20 requests, then
    // one token replenished every 20 seconds. The extractor reads
    // `CF-Connecting-IP`/`X-Forwarded-For`, so one client cannot exhaust the
    // login budget for the whole site (the previous global key extractor made
    // that possible). Requires the origin to be reachable via Cloudflare only
    // so those headers cannot be spoofed.
    let governor_conf = GovernorConfigBuilder::default()
        .per_second(20)
        .burst_size(20)
        .key_extractor(ClientIpKeyExtractor)
        .finish()
        .expect("valid governor config");

    Router::new()
        .route("/google", post(google_login))
        .route("/admin/login", post(admin_login))
        .route("/refresh", post(refresh_token))
        .route("/logout", post(logout))
        .layer(GovernorLayer::new(governor_conf))
}

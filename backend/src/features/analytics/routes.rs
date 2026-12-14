use axum::Router;
use axum::routing::{get, post};
use tower_governor::GovernorLayer;
use tower_governor::governor::GovernorConfigBuilder;

use crate::core::net::ClientIpKeyExtractor;
use crate::features::analytics::handler;

/// Public visit beacons (mounted under `/api/visits`).
///
/// 2 requests/second per client IP with a burst of 30 is far above the real
/// usage (one page view per route change + one heartbeat per minute) but keeps
/// a scripted client from growing the table without bound.
pub fn public_router() -> Router {
    let governor_conf = GovernorConfigBuilder::default()
        .per_second(2)
        .burst_size(30)
        .key_extractor(ClientIpKeyExtractor)
        .finish()
        .expect("valid visitor rate-limit config");

    Router::new()
        .route("/", post(handler::track))
        .layer(GovernorLayer::new(governor_conf))
}

/// Admin dashboard (mounted under `/api/admin`, JWT already enforced).
pub fn admin_router() -> Router {
    Router::new().route("/visitors", get(handler::stats))
}

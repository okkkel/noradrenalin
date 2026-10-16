use crate::core::config::AppState;
use crate::features::interactions::handler;
use axum::Router;
use axum::routing::{get, post};

/// JWT-protected interaction routes.
///
/// The orchestrator mounts this router under `/api/videos` inside the
/// protected route group of `core/router.rs` (frozen topology, see
/// `CONTRACTS.md`).
pub fn router() -> Router<AppState> {
    Router::new()
        .route("/{id}/like", post(handler::like).delete(handler::unlike))
        .route(
            "/{id}/dislike",
            post(handler::dislike).delete(handler::undislike),
        )
        .route("/{id}/share", post(handler::share))
        .route("/{id}/save", post(handler::save).delete(handler::unsave))
        .route("/{id}/view", post(handler::view))
        .route("/{id}/stats", get(handler::stats))
}

/// Public deep-link route: `GET /api/videos/{id}` without JWT.
///
/// Deliberately separate from [`router()`]: the frozen wave-0 assembly puts
/// every `/api/videos` route behind `require_jwt`, but `CONTRACTS.md` freezes
/// the video detail endpoint as public so share links open for logged-out
/// visitors. The orchestrator registers this router in the public route group
/// during integration, e.g.:
///
/// ```ignore
/// public_routes.nest("/api/videos", crate::features::interactions::public_router())
/// ```
///
/// Until that registration happens the path is simply not served.
pub fn public_router() -> Router<AppState> {
    Router::new().route("/{id}", get(handler::get_video))
}

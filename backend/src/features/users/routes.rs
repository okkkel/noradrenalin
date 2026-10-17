use crate::core::config::AppState;
use crate::features::users::handler;
use crate::features::users::types::{MAX_AVATAR_BYTES, MAX_BANNER_BYTES};
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post, put};

/// User profile/settings routes.
///
/// The orchestrator mounts this router under `/api/users` inside the protected
/// route group of `core/router.rs` (frozen topology, see `CONTRACTS.md` §13).
///
/// Topology notes:
/// * `GET`/`PATCH`/`DELETE /me` share one `.route` registration — axum panics
///   on duplicate path registrations, only the union of methods is allowed.
/// * The local avatar/banner uploads are the approved local-fallback extension
///   (mirrors the comment-image flow): the body cap sits one kilobyte above
///   the media limit so the service can answer a clean 413.
pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/me",
            get(handler::me)
                .patch(handler::update_profile)
                .delete(handler::delete_me),
        )
        .route(
            "/me/settings",
            get(handler::get_settings).put(handler::update_settings),
        )
        .route("/me/saved", get(handler::saved_videos))
        .route("/me/liked", get(handler::liked_videos))
        .route("/me/avatar/presign", post(handler::presign_avatar))
        .route(
            "/me/avatar/local/{*key}",
            put(handler::upload_local_avatar)
                .layer(DefaultBodyLimit::max(MAX_AVATAR_BYTES as usize + 1024)),
        )
        .route("/me/banner/presign", post(handler::presign_banner))
        .route(
            "/me/banner/local/{*key}",
            put(handler::upload_local_banner)
                .layer(DefaultBodyLimit::max(MAX_BANNER_BYTES as usize + 1024)),
        )
        .route("/me/password", post(handler::change_password))
        .route("/me/public-key", put(handler::put_public_key))
        .route("/me/videos", get(handler::my_videos))
        .route("/{id}", get(handler::get_user))
        .route("/{id}/videos", get(handler::user_videos))
        .route("/{id}/public-key", get(handler::get_public_key))
}

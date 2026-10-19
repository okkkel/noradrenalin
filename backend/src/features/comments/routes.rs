use crate::core::config::AppState;
use crate::features::comments::handler;
use crate::features::comments::types::MAX_COMMENT_IMAGE_BYTES;
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{delete, get, post, put};

/// Comment routes (list/create/delete, likes, image presign + local upload).
///
/// The orchestrator mounts this router under `/api` inside the protected
/// route group of `core/router.rs` (frozen topology, see `CONTRACTS.md`).
///
/// The local upload route is the approved topology extension for the
/// local-fallback mode (no R2 configured): `uploadUrl` from the presign
/// endpoint points here and the body is capped one kilobyte above the image
/// limit so the service can answer with a clean 413 instead of a body-limit
/// rejection.
pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/videos/{id}/comments",
            get(handler::list).post(handler::create),
        )
        .route("/comments/{id}", delete(handler::delete_comment))
        .route(
            "/comments/{id}/like",
            post(handler::like).delete(handler::unlike),
        )
        .route("/comment-images/presign", post(handler::presign_image))
        .route(
            "/comment-images/local/{*key}",
            put(handler::upload_local_image).layer(DefaultBodyLimit::max(
                MAX_COMMENT_IMAGE_BYTES as usize + 1024,
            )),
        )
}

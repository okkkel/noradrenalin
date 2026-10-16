use crate::core::config::AppState;
use crate::features::upload::handler::{
    abort_upload, complete_upload, initiate_upload, upload_local_part,
};
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post, put};

const MAX_LOCAL_PART_BYTES: usize = 8 * 1024 * 1024;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/upload/initiate", post(initiate_upload))
        .route("/upload/complete", post(complete_upload))
        .route("/upload/abort", post(abort_upload))
        .route(
            "/upload/local/{session_id}/{part_number}",
            put(upload_local_part),
        )
        .layer(DefaultBodyLimit::max(MAX_LOCAL_PART_BYTES))
}

/// Upload job routes (status, SSE event ticket, event stream) — agent C.
///
/// Auth model: `/{id}/status` and `/{id}/event-ticket` validate the bearer
/// token via [`super::auth::AuthedUser`] and `/{id}/events` is authenticated
/// **only** by the short-lived `?ticket=` query parameter (browser
/// `EventSource` cannot send an `Authorization` header). This router therefore
/// works when mounted outside the globally JWT-protected route group, while
/// still reusing an already validated user id when it is mounted inside it.
pub fn jobs_router() -> Router<AppState> {
    Router::new()
        .route("/{id}/status", get(super::sse::status))
        .route("/{id}/event-ticket", post(super::sse::event_ticket))
        .route("/{id}/events", get(super::sse::events))
}

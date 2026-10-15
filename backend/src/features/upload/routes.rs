use crate::core::config::AppState;
use crate::features::upload::handler::{
    abort_upload, complete_upload, initiate_upload, upload_local_part,
};
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{post, put};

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

/// Upload job routes (status, SSE event ticket, event stream) — filled in wave 1 (agent C).
pub fn jobs_router() -> Router<AppState> {
    Router::new()
}

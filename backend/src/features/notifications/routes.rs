use axum::Router;
use axum::routing::{get, post};

use crate::features::notifications::handler;

/// JWT-protected notification routes (mounted under `/api/notifications`).
pub fn router() -> Router {
    Router::new()
        .route("/", get(handler::list))
        .route("/unread-count", get(handler::unread_count))
        .route("/read-all", post(handler::mark_all_read))
        .route("/{id}/read", post(handler::mark_read))
}

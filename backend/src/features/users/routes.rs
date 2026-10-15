use crate::core::config::AppState;
use crate::features::users::handler;
use axum::{Router, routing::get};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/me", get(handler::me))
        .route("/{id}", get(handler::get_user))
        .route("/me/videos", get(handler::my_videos))
        .route("/{id}/videos", get(handler::user_videos))
}
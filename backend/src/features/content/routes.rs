use crate::features::content::handler;
use axum::{Router, routing::get};

pub fn router() -> Router {
    Router::new()
        .route("/", get(handler::feed))
        .route("/discover", get(handler::discover))
        .route("/discover/search", get(handler::search_videos))
        .route("/discover/trends", get(handler::trends))
}

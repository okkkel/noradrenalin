use crate::core::config::AppState;
use crate::features::telemetry::handler;
use axum::Router;
use axum::routing::post;

pub fn router() -> Router<AppState> {
    Router::new().route("/batch", post(handler::batch))
}

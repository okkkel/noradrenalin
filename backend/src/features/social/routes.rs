use crate::core::config::AppState;
use axum::Router;

/// Social routes (follows, friends, search) — filled in wave 1 (agent A).
pub fn router() -> Router<AppState> {
    Router::new()
}

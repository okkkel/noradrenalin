use crate::core::config::AppState;
use axum::Router;

/// Interaction routes (like/dislike/share/view/stats) — filled in wave 1 (agent B).
pub fn router() -> Router<AppState> {
    Router::new()
}

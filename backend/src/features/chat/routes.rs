use crate::core::config::AppState;
use axum::Router;

/// Chat routes (tickets, WebSocket, conversations, messages) — filled in wave 1 (agent C).
pub fn router() -> Router<AppState> {
    Router::new()
}

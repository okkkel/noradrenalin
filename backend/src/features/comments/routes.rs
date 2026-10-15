use crate::core::config::AppState;
use axum::Router;

/// Comment routes (list/create/delete, likes, image presign) — filled in wave 1 (agent B).
pub fn router() -> Router<AppState> {
    Router::new()
}

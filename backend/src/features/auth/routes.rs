use crate::core::config::AppState;
use crate::features::auth::handler::{admin_login, google_login, refresh_token};
use axum::Router;
use axum::routing::post;

/// Sub-Router for the /api/auth module
pub fn router() -> Router<AppState> {
    Router::new()
        .route("/google", post(google_login))
        .route("/admin/login", post(admin_login))
        .route("/refresh", post(refresh_token))
}

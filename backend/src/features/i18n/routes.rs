use crate::core::config::AppState;
use crate::features::i18n::handler;
use axum::Router;
use axum::routing::{get, put};

/// Public i18n routes (mounted under `/api/i18n`, no JWT).
pub fn public_router() -> Router<AppState> {
    Router::new()
        .route("/languages", get(handler::languages))
        .route("/bundle/{code}", get(handler::bundle))
}

/// Admin i18n routes (mounted under `/api/i18n` behind `require_jwt`).
///
/// The JWT middleware guarantees an authenticated user; the handlers enforce
/// `users.role = 'admin'` and answer 403 otherwise.
pub fn admin_router() -> Router<AppState> {
    Router::new()
        .route(
            "/translations",
            get(handler::list_translations).put(handler::upsert_translation),
        )
        .route("/languages/{code}", put(handler::update_language))
}

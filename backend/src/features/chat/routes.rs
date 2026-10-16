use crate::core::config::AppState;
use axum::Router;
use axum::routing::{get, post};

/// Chat routes (tickets, WebSocket, conversations, messages) — agent C.
///
/// Auth model: REST endpoints validate the bearer token via
/// [`crate::features::upload::auth::AuthedUser`], `GET /ws` is authenticated
/// **only** by the short-lived single-use `?ticket=` query parameter (browser
/// `WebSocket` cannot send an `Authorization` header). This router therefore
/// works when mounted outside the globally JWT-protected route group, while
/// still reusing an already validated user id when it is mounted inside it.
pub fn router() -> Router<AppState> {
    Router::new()
        .route("/ws", get(super::ws::ws_handler))
        .route("/ws-ticket", post(super::handler::ws_ticket))
        .route("/unread", get(super::handler::unread_count))
        .route(
            "/conversations",
            get(super::handler::list_conversations).post(super::handler::create_conversation),
        )
        .route("/conversations/{id}", get(super::handler::get_conversation))
        .route(
            "/conversations/{id}/messages",
            get(super::handler::list_messages).post(super::handler::post_message),
        )
        .route(
            "/messages/{id}/delivered",
            post(super::handler::mark_delivered),
        )
        .route("/messages/{id}/read", post(super::handler::mark_read))
}

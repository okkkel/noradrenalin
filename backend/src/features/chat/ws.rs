//! WebSocket endpoint of the chat feature.
//!
//! `GET /api/chat/ws?ticket=…` upgrades the connection after verifying the
//! short-lived, single-use ticket (browser `WebSocket` cannot send an
//! `Authorization` header). All outgoing frames of a user flow through
//! [`ChatHub`], so the offline catch-up and this connection share one path.
//! Tickets are never logged.

use axum::Extension;
use axum::extract::Query;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};

use axum::response::Response;
use futures::{SinkExt, StreamExt};
use std::sync::Arc;
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

use super::error::ChatError;
use super::service;
use super::tickets;
use super::types::{ClientFrame, ServerFrame, WsQuery};
use crate::core::config::AppState;
use crate::features::auth::repository as auth_repository;

/// `GET /api/chat/ws?ticket=…` — verifies the ticket and upgrades to WebSocket.
pub async fn ws_handler(
    Extension(state): Extension<Arc<AppState>>,
    Query(query): Query<WsQuery>,
    ws: WebSocketUpgrade,
) -> Result<Response, ChatError> {
    let ticket = query
        .ticket
        .as_deref()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| ChatError::Unauthorized("Missing WebSocket ticket".to_string()))?;

    let claims = tickets::consume_ws_ticket(&state.config, ticket)?;
    let user_id = Uuid::parse_str(&claims.sub)
        .map_err(|_| ChatError::Unauthorized("Invalid WebSocket ticket".to_string()))?;

    // Even a valid ticket must not revive deleted or banned accounts.
    match auth_repository::find_user_by_id(&state.db, &user_id.to_string()).await {
        Ok(Some(user)) if !user.is_banned => {}
        Ok(_) => {
            return Err(ChatError::Unauthorized(
                "User account unavailable".to_string(),
            ));
        }
        Err(error) => {
            tracing::error!(user_id = %user_id, error = %error, "Chat WebSocket auth lookup failed");
            return Err(ChatError::Database(error));
        }
    }

    tracing::info!(user_id = %user_id, "Chat WebSocket connecting");
    Ok(ws.on_upgrade(move |socket| handle_socket(state, socket, user_id)))
}

/// Drives one WebSocket connection: hub → socket writer plus socket → handler loop.
async fn handle_socket(state: Arc<AppState>, socket: WebSocket, user_id: Uuid) {
    // Subscribe **before** the offline catch-up so frames committed in between
    // are never lost (duplicates are deduplicated client-side by message id).
    let mut receiver = state.chat_hub.subscribe(user_id);
    let (mut sink, mut stream) = socket.split();

    let writer = tokio::spawn(async move {
        loop {
            match receiver.recv().await {
                Ok(frame) => {
                    let text = match serde_json::to_string(&frame) {
                        Ok(text) => text,
                        Err(error) => {
                            tracing::error!(error = %error, "Failed to encode chat server frame");
                            continue;
                        }
                    };
                    if let Err(error) = sink.send(Message::Text(text.into())).await {
                        tracing::debug!(error = %error, "Chat WebSocket write failed; closing");
                        break;
                    }
                }
                Err(RecvError::Lagged(skipped)) => {
                    tracing::warn!(
                        user_id = %user_id,
                        skipped = skipped,
                        "Chat WebSocket client lagged behind broadcast stream"
                    );
                }
                Err(RecvError::Closed) => break,
            }
        }
    });

    if let Err(error) = service::deliver_pending(&state, user_id).await {
        tracing::warn!(
            user_id = %user_id,
            error = %error,
            "Failed to deliver pending chat messages on connect"
        );
    }

    while let Some(Ok(message)) = stream.next().await {
        match message {
            Message::Text(text) => match serde_json::from_str::<ClientFrame>(&text) {
                Ok(frame) => service::handle_client_frame(&state, user_id, frame).await,
                Err(error) => {
                    tracing::debug!(user_id = %user_id, error = %error, "Invalid chat client frame");
                    state.chat_hub.send_to_user(
                        user_id,
                        ServerFrame::error("invalid_frame", "Malformed client frame"),
                    );
                }
            },
            Message::Close(_) => break,
            Message::Binary(_) | Message::Ping(_) | Message::Pong(_) => {}
        }
    }

    writer.abort();
    tracing::info!(user_id = %user_id, "Chat WebSocket disconnected");
}

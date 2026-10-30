//! REST handlers of the chat feature (tickets, conversations, messages, receipts).
//!
//! All endpoints authenticate via the bearer-token [`AuthedUser`] extractor so
//! they work whether `/api/chat` is mounted inside or outside the globally
//! JWT-protected route group (see `upload/auth.rs` for the rationale).

use axum::Extension;
use axum::Json;
use axum::extract::{Path, Query};

use axum::http::StatusCode;
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

use crate::core::config::AppState;

use super::error::ChatError;
use super::service;
use super::tickets;
use super::types::{
    ConversationDto, CreateConversationRequest, MessageDto, MessagesPage, MessagesQuery,
    PostMessageRequest, UnreadCountResponse, WsTicketResponse,
};
use crate::features::upload::auth::AuthedUser;

fn parse_message_id(message_id: &str) -> Result<(), ChatError> {
    if Uuid::parse_str(message_id).is_err() {
        return Err(ChatError::NotFound("Message not found".to_string()));
    }
    Ok(())
}

#[utoipa::path(
    post,
    path = "/api/chat/ws-ticket",
    responses((status = 200, description = "WebSocket ticket")),
    tag = "chat"
)]
/// `POST /api/chat/ws-ticket` — issues a 60 s single-use WebSocket ticket.
pub async fn ws_ticket(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
) -> Result<Json<WsTicketResponse>, ChatError> {
    Ok(Json(tickets::create_ws_ticket(&state.config, user_id)?))
}

#[utoipa::path(
    post,
    path = "/api/chat/conversations",
    responses((status = 200, description = "Conversation created")),
    tag = "chat"
)]
/// `POST /api/chat/conversations` — idempotently creates the 1:1 conversation.
pub async fn create_conversation(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
    Json(request): Json<CreateConversationRequest>,
) -> Result<Json<serde_json::Value>, ChatError> {
    let peer = Uuid::parse_str(&request.user_id)
        .map_err(|_| ChatError::BadRequest("Invalid userId".to_string()))?;

    let id = service::create_or_get_conversation(&state, user_id, peer).await?;
    Ok(Json(json!({ "id": id })))
}

#[utoipa::path(
    get,
    path = "/api/chat/conversations",
    responses((status = 200, description = "Conversation list")),
    tag = "chat"
)]
/// `GET /api/chat/conversations` — conversation list with peer, last message and unread count.
pub async fn list_conversations(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
) -> Result<Json<Vec<ConversationDto>>, ChatError> {
    Ok(Json(service::list_conversations(&state, user_id).await?))
}

#[utoipa::path(
    get,
    path = "/api/chat/conversations/{id}",
    responses((status = 200, description = "Conversation")),
    tag = "chat"
)]
/// `GET /api/chat/conversations/{id}` — one conversation (membership checked, else 404).
pub async fn get_conversation(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
    Path(conversation_id): Path<String>,
) -> Result<Json<ConversationDto>, ChatError> {
    Ok(Json(
        service::get_conversation(&state, user_id, &conversation_id).await?,
    ))
}

#[utoipa::path(
    get,
    path = "/api/chat/unread",
    responses((status = 200, description = "Unread count")),
    tag = "chat"
)]
/// `GET /api/chat/unread` — total unread messages across all conversations.
pub async fn unread_count(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
) -> Result<Json<UnreadCountResponse>, ChatError> {
    let total = service::unread_total(&state, user_id).await?;
    Ok(Json(UnreadCountResponse { total }))
}

#[utoipa::path(
    get,
    path = "/api/chat/conversations/{id}/messages",
    responses((status = 200, description = "Message page")),
    tag = "chat"
)]
/// `GET /api/chat/conversations/{id}/messages?cursor=` — paged message history.
pub async fn list_messages(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
    Path(conversation_id): Path<String>,
    Query(query): Query<MessagesQuery>,
) -> Result<Json<MessagesPage>, ChatError> {
    let page = service::list_messages(&state, user_id, &conversation_id, query.cursor).await?;
    Ok(Json(page))
}

#[utoipa::path(
    post,
    path = "/api/chat/conversations/{id}/messages",
    responses((status = 200, description = "Message sent")),
    tag = "chat"
)]
/// `POST /api/chat/conversations/{id}/messages` — REST fallback for offline sends.
pub async fn post_message(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
    Path(conversation_id): Path<String>,
    Json(request): Json<PostMessageRequest>,
) -> Result<(StatusCode, Json<MessageDto>), ChatError> {
    let message = service::send_message(
        &state,
        user_id,
        &conversation_id,
        &request.kind,
        request.body,
        request.video_id,
    )
    .await?;

    Ok((StatusCode::CREATED, Json(message)))
}

#[utoipa::path(
    post,
    path = "/api/chat/messages/{id}/delivered",
    responses((status = 200, description = "Delivered")),
    tag = "chat"
)]
/// `POST /api/chat/messages/{id}/delivered` — delivery acknowledgement.
pub async fn mark_delivered(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
    Path(message_id): Path<String>,
) -> Result<StatusCode, ChatError> {
    parse_message_id(&message_id)?;
    service::mark_delivered(&state, user_id, &message_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/chat/messages/{id}/read",
    responses((status = 200, description = "Read")),
    tag = "chat"
)]
/// `POST /api/chat/messages/{id}/read` — read acknowledgement (implies delivered).
pub async fn mark_read(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
    Path(message_id): Path<String>,
) -> Result<StatusCode, ChatError> {
    parse_message_id(&message_id)?;
    service::mark_read(&state, user_id, &message_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

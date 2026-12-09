use uuid::Uuid;

use super::super::error::ChatError;
use super::super::repository;
use super::super::types::{MessageDto, ReceiptStatus, ServerFrame};
use super::fanout;
use crate::core::config::AppState;

/// Loads a message for a receipt update, enforcing membership and receiver role.
pub(crate) async fn load_receipt_target(
    state: &AppState,
    user: Uuid,
    message_id: &str,
) -> Result<MessageDto, ChatError> {
    let user_id = user.to_string();
    let message = repository::load_message(&state.db, message_id)
        .await?
        .ok_or_else(|| ChatError::NotFound("Message not found".to_string()))?;

    if !repository::is_member(&state.db, &message.conversation_id, &user_id).await? {
        return Err(ChatError::NotFound("Message not found".to_string()));
    }
    if message.sender_id == user_id {
        return Err(ChatError::BadRequest(
            "Sender cannot acknowledge their own message".to_string(),
        ));
    }

    Ok(message.into_dto())
}

/// Marks a received message as delivered and informs the sender.
pub async fn mark_delivered(
    state: &AppState,
    user: Uuid,
    message_id: &str,
) -> Result<(), ChatError> {
    let message = load_receipt_target(state, user, message_id).await?;
    let now = chrono::Utc::now().timestamp();

    repository::mark_receipt_delivered(&state.db, message_id, &user.to_string(), now).await?;
    fanout::notify_receipt(state, &message, user, ReceiptStatus::Delivered).await
}

/// Marks a received message as read (implies delivered) and informs the sender.
pub async fn mark_read(state: &AppState, user: Uuid, message_id: &str) -> Result<(), ChatError> {
    let message = load_receipt_target(state, user, message_id).await?;
    let now = chrono::Utc::now().timestamp();

    repository::mark_receipt_read(&state.db, message_id, &user.to_string(), now).await?;
    fanout::notify_receipt(state, &message, user, ReceiptStatus::Read).await
}

/// Pushes all undelivered messages of a freshly connected user and sends
/// `delivered` receipts to their senders (offline catch-up).
pub async fn deliver_pending(state: &AppState, user: Uuid) -> Result<(), ChatError> {
    let user_id = user.to_string();
    let message_ids = repository::pending_message_ids(&state.db, &user_id).await?;

    if message_ids.is_empty() {
        return Ok(());
    }

    let now = chrono::Utc::now().timestamp();
    let mut delivered = 0usize;

    for message_id in message_ids {
        let Some(row) = repository::load_message(&state.db, &message_id).await? else {
            continue;
        };
        let message = row.into_dto();

        repository::mark_receipt_delivered(&state.db, &message_id, &user_id, now).await?;
        state.chat_hub.send_to_user(
            user,
            ServerFrame::Message {
                message: message.clone(),
            },
        );
        fanout::notify_receipt(state, &message, user, ReceiptStatus::Delivered).await?;
        delivered += 1;
    }

    tracing::info!(
        user_id = %user,
        count = delivered,
        "Delivered missed chat messages after (re)connect"
    );

    Ok(())
}

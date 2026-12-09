use uuid::Uuid;

use super::super::error::ChatError;
use super::super::repository;
use super::super::types::{ConversationDto, ServerFrame};
use crate::core::config::AppState;

/// Creates the 1:1 conversation between two users or returns the existing one (idempotent).
///
/// Enforcement of the target's wave-2 DM policy (`user_settings.dm_policy`)
/// happens **after** the existing-conversation lookup: a conversation that
/// already exists stays usable even when the peer later switches to `nobody`.
pub async fn create_or_get_conversation(
    state: &AppState,
    user: Uuid,
    peer: Uuid,
) -> Result<String, ChatError> {
    if user == peer {
        return Err(ChatError::BadRequest(
            "Cannot start a conversation with yourself".to_string(),
        ));
    }

    let user_id = user.to_string();
    let peer_id = peer.to_string();

    if !repository::user_exists(&state.db, &peer_id).await? {
        return Err(ChatError::NotFound("User not found".to_string()));
    }

    // Existing 1:1 conversations always win over the DM policy (Bestandsschutz).
    if let Some(id) = repository::find_1to1_conversation(&state.db, &user_id, &peer_id).await? {
        return Ok(id);
    }

    enforce_dm_policy(state, &user_id, &peer_id).await?;

    // Single-node SQLite stack: concurrent double-creation is not a practical
    // concern; a rare duplicate would still be usable (both sides pick one).
    let id = repository::create_conversation(&state.db, &user_id, &peer_id).await?;

    // Wave-2 additive hint: both sides refresh their conversation list so the
    // new (still empty) conversation shows up immediately.
    state
        .chat_hub
        .send_to_user(user, ServerFrame::ConversationsChanged);
    state
        .chat_hub
        .send_to_user(peer, ServerFrame::ConversationsChanged);

    Ok(id)
}

/// Applies the wave-2 DM policy of the **target** user to a new conversation.
///
/// - `nobody` → 403 `This user does not accept messages`
/// - `friends` → only with an accepted friendship, else 403
///   `This user only accepts messages from friends`
/// - `everyone` (and unknown future values) → allowed
pub(crate) async fn enforce_dm_policy(
    state: &AppState,
    user_id: &str,
    peer_id: &str,
) -> Result<(), ChatError> {
    match repository::dm_policy(&state.db, peer_id).await?.as_str() {
        "nobody" => Err(ChatError::Forbidden(
            "This user does not accept messages".to_string(),
        )),
        "friends" => {
            if repository::accepted_friendship_exists(&state.db, user_id, peer_id).await? {
                Ok(())
            } else {
                Err(ChatError::Forbidden(
                    "This user only accepts messages from friends".to_string(),
                ))
            }
        }
        _ => Ok(()),
    }
}

/// Conversation list of a user (peer, last message, unread count).
pub async fn list_conversations(
    state: &AppState,
    user: Uuid,
) -> Result<Vec<ConversationDto>, ChatError> {
    let user_id = user.to_string();
    let rows = repository::user_conversations(&state.db, &user_id).await?;

    let mut conversations = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(dto) = conversation_dto(state, &row.id, &user_id).await? else {
            // Not a 1:1 conversation (or orphaned membership) — not part of the contract.
            tracing::debug!(conversation_id = %row.id, "Skipping non-1:1 conversation");
            continue;
        };
        conversations.push(dto);
    }

    // Most recent activity first.
    conversations.sort_by_key(|conversation| {
        std::cmp::Reverse(
            conversation
                .last_message
                .as_ref()
                .map_or(0, |message| message.created_at),
        )
    });

    Ok(conversations)
}

/// One conversation of a member (`GET /api/chat/conversations/{id}`).
///
/// Same DTO shape as the list entry; 404 when the requester is not a member
/// (membership is not leaked to strangers).
pub async fn get_conversation(
    state: &AppState,
    user: Uuid,
    conversation_id: &str,
) -> Result<ConversationDto, ChatError> {
    let user_id = user.to_string();

    if !repository::is_member(&state.db, conversation_id, &user_id).await? {
        return Err(ChatError::NotFound("Conversation not found".to_string()));
    }

    conversation_dto(state, conversation_id, &user_id)
        .await?
        .ok_or_else(|| ChatError::NotFound("Conversation not found".to_string()))
}

/// Total unread messages across all conversations of a user
/// (`GET /api/chat/unread`, NavBadge source).
pub async fn unread_total(state: &AppState, user: Uuid) -> Result<i64, ChatError> {
    Ok(repository::total_unread_count(&state.db, &user.to_string()).await?)
}

/// Builds the list entry of one conversation for `user_id`; `None` when the
/// conversation has no visible peer (not a 1:1 or orphaned membership).
pub(crate) async fn conversation_dto(
    state: &AppState,
    conversation_id: &str,
    user_id: &str,
) -> Result<Option<ConversationDto>, ChatError> {
    let Some(peer) = repository::conversation_peer(&state.db, conversation_id, user_id).await?
    else {
        return Ok(None);
    };

    let last_message = match repository::last_message_id(&state.db, conversation_id).await? {
        Some(message_id) => repository::load_message(&state.db, &message_id)
            .await?
            .map(|row| row.into_dto()),
        None => None,
    };

    let unread_count = repository::unread_count(&state.db, conversation_id, user_id).await?;

    Ok(Some(ConversationDto {
        id: conversation_id.to_string(),
        peer,
        last_message,
        unread_count,
    }))
}

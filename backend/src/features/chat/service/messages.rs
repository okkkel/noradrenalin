use uuid::Uuid;

use super::super::error::ChatError;
use super::super::repository;
use super::super::types::{MAX_MESSAGE_CHARS, MessageDto, MessagesPage, ServerFrame};
use crate::core::config::AppState;

/// Cursor of the messages pagination: `"{created_at}:{message_id}"`.
pub fn format_cursor(created_at: i64, message_id: &str) -> String {
    format!("{created_at}:{message_id}")
}

pub fn parse_cursor(raw: &str) -> Option<(i64, String)> {
    let (at, id) = raw.split_once(':')?;
    let at = at.parse::<i64>().ok()?;
    if id.is_empty() {
        return None;
    }
    Some((at, id.to_string()))
}

/// Validates, persists and fans out a new message.
pub async fn send_message(
    state: &AppState,
    sender: Uuid,
    conversation_id: &str,
    kind: &str,
    body: Option<String>,
    video_id: Option<String>,
) -> Result<MessageDto, ChatError> {
    let sender_id = sender.to_string();

    if !repository::is_member(&state.db, conversation_id, &sender_id).await? {
        return Err(ChatError::NotFound("Conversation not found".to_string()));
    }

    let (kind, body, video_id) = match kind {
        "text" => {
            let body = body.unwrap_or_default();
            if body.trim().is_empty() {
                return Err(ChatError::BadRequest(
                    "Text messages need a non-empty body".to_string(),
                ));
            }
            // Wave 3: the body is an opaque blob (plain text or an `enc:v1:…`
            // envelope). Only the length is validated; the content is never
            // parsed, transformed or logged.
            if body.chars().count() > MAX_MESSAGE_CHARS {
                return Err(ChatError::BadRequest(format!(
                    "Text messages must be at most {MAX_MESSAGE_CHARS} characters"
                )));
            }
            ("text", Some(body), None)
        }
        "video" => {
            let video_id = video_id.ok_or_else(|| {
                ChatError::BadRequest("Video messages need a videoId".to_string())
            })?;
            if !repository::video_exists(&state.db, &video_id).await? {
                return Err(ChatError::NotFound("Video not found".to_string()));
            }
            ("video", None, Some(video_id))
        }
        other => {
            return Err(ChatError::BadRequest(format!(
                "Unsupported message kind: {other}"
            )));
        }
    };

    let message_id = Uuid::new_v4().to_string();
    let created_at = chrono::Utc::now().timestamp();

    repository::insert_message(
        &state.db,
        &message_id,
        conversation_id,
        &sender_id,
        kind,
        body.as_deref(),
        video_id.as_deref(),
        created_at,
    )
    .await?;

    let message = repository::load_message(&state.db, &message_id)
        .await?
        .ok_or_else(|| ChatError::NotFound("Message not found after insert".to_string()))?;
    let dto = message.into_dto();

    // Fan out to every member (including the sender's other sockets/tabs):
    // the message itself plus the additive list-refresh hint.
    let members = repository::conversation_member_ids(&state.db, conversation_id).await?;
    for member in members {
        let delivered = state.chat_hub.send_to_user(
            member,
            ServerFrame::Message {
                message: dto.clone(),
            },
        );
        state
            .chat_hub
            .send_to_user(member, ServerFrame::ConversationsChanged);
        if delivered == 0 {
            tracing::debug!(
                user_id = %member,
                message_id = %dto.id,
                "Chat recipient offline; message persisted for catch-up delivery"
            );
        }
    }

    tracing::debug!(
        message_id = %dto.id,
        conversation_id = %conversation_id,
        kind = %dto.kind,
        "Chat message sent"
    );

    Ok(dto)
}

/// Loads messages of a conversation (one page, oldest first) for a member.
pub async fn list_messages(
    state: &AppState,
    user: Uuid,
    conversation_id: &str,
    cursor: Option<String>,
) -> Result<MessagesPage, ChatError> {
    let user_id = user.to_string();

    if !repository::is_member(&state.db, conversation_id, &user_id).await? {
        return Err(ChatError::NotFound("Conversation not found".to_string()));
    }

    let parsed_cursor = cursor.as_deref().and_then(parse_cursor);
    let mut rows = repository::list_messages_page(
        &state.db,
        conversation_id,
        parsed_cursor.as_ref().map(|(at, id)| (*at, id.as_str())),
        repository::MESSAGE_PAGE_SIZE,
    )
    .await?;

    let has_more = rows.len() as i64 == repository::MESSAGE_PAGE_SIZE;
    let next_cursor = if has_more {
        rows.last()
            .map(|row| format_cursor(row.created_at, &row.id))
    } else {
        None
    };

    rows.reverse();
    Ok(MessagesPage {
        messages: rows.into_iter().map(|row| row.into_dto()).collect(),
        next_cursor,
    })
}

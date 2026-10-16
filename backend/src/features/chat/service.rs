//! Chat business logic shared by the REST handlers and the WebSocket loop.
//!
//! Receipt semantics (frozen contract): every message creates an undelivered
//! receipt row for each non-sender member. `delivered` fills `delivered_at`,
//! `read` fills `read_at` and implies delivery. When a user connects, all of
//! their undelivered messages are pushed and the senders get a `delivered`
//! receipt (catch-up for offline delivery).

use uuid::Uuid;

use super::error::ChatError;
use super::repository::{self, MESSAGE_PAGE_SIZE};
use super::types::{
    ClientFrame, ConversationDto, MAX_MESSAGE_CHARS, MessageDto, MessagesPage, ReceiptStatus,
    ServerFrame,
};
use crate::core::config::AppState;

/// Cursor of the messages pagination: `"{created_at}:{message_id}"`.
fn format_cursor(created_at: i64, message_id: &str) -> String {
    format!("{created_at}:{message_id}")
}

fn parse_cursor(raw: &str) -> Option<(i64, String)> {
    let (at, id) = raw.split_once(':')?;
    let at = at.parse::<i64>().ok()?;
    if id.is_empty() {
        return None;
    }
    Some((at, id.to_string()))
}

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
async fn enforce_dm_policy(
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
        MESSAGE_PAGE_SIZE,
    )
    .await?;

    let has_more = rows.len() as i64 == MESSAGE_PAGE_SIZE;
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
async fn conversation_dto(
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

/// Sends a `receipt` frame for `message` to all members except `by`.
async fn notify_receipt(
    state: &AppState,
    message: &MessageDto,
    by: Uuid,
    status: ReceiptStatus,
) -> Result<(), ChatError> {
    let members = repository::conversation_member_ids(&state.db, &message.conversation_id).await?;
    for member in members {
        if member == by {
            continue;
        }
        state.chat_hub.send_to_user(
            member,
            ServerFrame::Receipt {
                message_id: message.id.clone(),
                user_id: by.to_string(),
                status,
            },
        );
    }
    Ok(())
}

/// Loads a message for a receipt update, enforcing membership and receiver role.
async fn load_receipt_target(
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
    notify_receipt(state, &message, user, ReceiptStatus::Delivered).await
}

/// Marks a received message as read (implies delivered) and informs the sender.
pub async fn mark_read(state: &AppState, user: Uuid, message_id: &str) -> Result<(), ChatError> {
    let message = load_receipt_target(state, user, message_id).await?;
    let now = chrono::Utc::now().timestamp();

    repository::mark_receipt_read(&state.db, message_id, &user.to_string(), now).await?;
    notify_receipt(state, &message, user, ReceiptStatus::Read).await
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
        notify_receipt(state, &message, user, ReceiptStatus::Delivered).await?;
        delivered += 1;
    }

    tracing::info!(
        user_id = %user,
        count = delivered,
        "Delivered missed chat messages after (re)connect"
    );

    Ok(())
}

/// Handles one decoded client frame from the WebSocket loop.
///
/// Errors are reported back to the sending user as `error` frames; receipts and
/// messages are pushed through the hub like live traffic.
pub async fn handle_client_frame(state: &AppState, user: Uuid, frame: ClientFrame) {
    let outcome = match frame {
        ClientFrame::Ping => {
            state.chat_hub.send_to_user(user, ServerFrame::Pong);
            return;
        }
        ClientFrame::Send {
            conversation_id,
            kind,
            body,
            video_id,
        } => send_message(state, user, &conversation_id, &kind, body, video_id)
            .await
            .map(|_| ()),
        ClientFrame::Delivered { message_id } => mark_delivered(state, user, &message_id).await,
        ClientFrame::Read { message_id } => mark_read(state, user, &message_id).await,
    };

    if let Err(err) = outcome {
        tracing::debug!(
            user_id = %user,
            code = err.ws_code(),
            reason = %err,
            "Chat frame rejected"
        );
        state.chat_hub.send_to_user(user, err.into_server_frame());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    use sqlx::SqlitePool;

    use crate::features::upload::test_support::{seed_user, seed_video, test_state};

    async fn recv_frame(
        receiver: &mut tokio::sync::broadcast::Receiver<ServerFrame>,
    ) -> ServerFrame {
        tokio::time::timeout(Duration::from_secs(2), receiver.recv())
            .await
            .expect("timed out waiting for chat frame")
            .expect("chat hub channel closed")
    }

    async fn expect_message_frame(
        receiver: &mut tokio::sync::broadcast::Receiver<ServerFrame>,
        message_id: &str,
    ) {
        match recv_frame(receiver).await {
            ServerFrame::Message { message } => assert_eq!(message.id, message_id),
            other => panic!("expected message frame, got {other:?}"),
        }
    }

    #[test]
    fn test_cursor_roundtrip() {
        let cursor = format_cursor(1_700_000_000, "abc-123");
        assert_eq!(cursor, "1700000000:abc-123");
        let (at, id) = parse_cursor(&cursor).unwrap();
        assert_eq!(at, 1_700_000_000);
        assert_eq!(id, "abc-123");
    }

    #[test]
    fn test_cursor_rejects_garbage() {
        assert!(parse_cursor("nonsense").is_none());
        assert!(parse_cursor("123:").is_none());
        assert!(parse_cursor("abc:def").is_none());
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_conversation_creation_is_idempotent(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        let state = test_state(pool).await;

        let first = create_or_get_conversation(&state, a, b).await.unwrap();
        let second = create_or_get_conversation(&state, b, a).await.unwrap();
        assert_eq!(first, second, "1:1 conversation must be reused both ways");

        assert!(matches!(
            create_or_get_conversation(&state, a, a).await,
            Err(ChatError::BadRequest(_))
        ));
        assert!(matches!(
            create_or_get_conversation(&state, a, Uuid::new_v4()).await,
            Err(ChatError::NotFound(_))
        ));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_send_deliver_read_receipt_flow(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        let state = test_state(pool).await;
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();

        let mut rx_a = state.chat_hub.subscribe(a);
        let mut rx_b = state.chat_hub.subscribe(b);

        let message = send_message(&state, a, &conversation, "text", Some("hello".into()), None)
            .await
            .unwrap();
        assert_eq!(message.sender_id, a.to_string());
        assert_eq!(message.kind, "text");
        assert!(message.receipt.delivered_at.is_none());

        // Both members receive the message frame (sender for multi-tab echo),
        // followed by the wave-2 additive list-refresh hint.
        expect_message_frame(&mut rx_a, &message.id).await;
        expect_message_frame(&mut rx_b, &message.id).await;
        assert!(matches!(
            recv_frame(&mut rx_a).await,
            ServerFrame::ConversationsChanged
        ));
        assert!(matches!(
            recv_frame(&mut rx_b).await,
            ServerFrame::ConversationsChanged
        ));

        // Delivery: only the sender is notified.
        mark_delivered(&state, b, &message.id).await.unwrap();
        match recv_frame(&mut rx_a).await {
            ServerFrame::Receipt {
                message_id,
                user_id,
                status,
            } => {
                assert_eq!(message_id, message.id);
                assert_eq!(user_id, b.to_string());
                assert_eq!(status, ReceiptStatus::Delivered);
            }
            other => panic!("expected delivered receipt, got {other:?}"),
        }

        let stored = repository::load_message(&state.db, &message.id)
            .await
            .unwrap()
            .unwrap();
        assert!(stored.receipt_delivered_at.is_some());
        assert!(stored.receipt_read_at.is_none());

        // Read implies delivered and notifies the sender again.
        mark_read(&state, b, &message.id).await.unwrap();
        match recv_frame(&mut rx_a).await {
            ServerFrame::Receipt { status, .. } => assert_eq!(status, ReceiptStatus::Read),
            other => panic!("expected read receipt, got {other:?}"),
        }

        let stored = repository::load_message(&state.db, &message.id)
            .await
            .unwrap()
            .unwrap();
        assert!(stored.receipt_delivered_at.is_some());
        assert!(stored.receipt_read_at.is_some());

        // The sender cannot acknowledge their own message.
        assert!(matches!(
            mark_read(&state, a, &message.id).await,
            Err(ChatError::BadRequest(_))
        ));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_offline_messages_are_pushed_on_connect(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        let state = test_state(pool).await;
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();

        // Bob is offline: the message is only persisted.
        let message = send_message(
            &state,
            a,
            &conversation,
            "text",
            Some("missed you".into()),
            None,
        )
        .await
        .unwrap();

        // Bob connects: hub subscribers now exist, then the catch-up runs.
        let mut rx_b = state.chat_hub.subscribe(b);
        let mut rx_a = state.chat_hub.subscribe(a);
        deliver_pending(&state, b).await.unwrap();

        expect_message_frame(&mut rx_b, &message.id).await;
        match recv_frame(&mut rx_a).await {
            ServerFrame::Receipt { status, .. } => assert_eq!(status, ReceiptStatus::Delivered),
            other => panic!("expected delivered receipt, got {other:?}"),
        }

        let stored = repository::load_message(&state.db, &message.id)
            .await
            .unwrap()
            .unwrap();
        assert!(stored.receipt_delivered_at.is_some());

        // A second catch-up must not re-deliver the same message.
        deliver_pending(&state, b).await.unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(150), rx_b.recv())
                .await
                .is_err(),
            "no duplicate delivery expected"
        );
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_message_validation_and_video_dto(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let stranger = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        seed_user(&pool, stranger, "Eve").await;
        seed_video(&pool, video, a, "ready").await;
        let state = test_state(pool).await;
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();

        let message = send_message(
            &state,
            a,
            &conversation,
            "video",
            None,
            Some(video.to_string()),
        )
        .await
        .unwrap();
        assert_eq!(message.kind, "video");
        assert!(message.body.is_none());
        let info = message.video.expect("video info joined server-side");
        assert_eq!(info.id, video.to_string());
        assert_eq!(info.title, "Test video");

        // Validation failures.
        assert!(matches!(
            send_message(&state, a, &conversation, "text", Some("   ".into()), None).await,
            Err(ChatError::BadRequest(_))
        ));
        assert!(matches!(
            send_message(&state, a, &conversation, "video", None, None).await,
            Err(ChatError::BadRequest(_))
        ));
        assert!(matches!(
            send_message(
                &state,
                a,
                &conversation,
                "video",
                None,
                Some(Uuid::new_v4().to_string())
            )
            .await,
            Err(ChatError::NotFound(_))
        ));
        assert!(matches!(
            send_message(&state, a, &conversation, "audio", None, None).await,
            Err(ChatError::BadRequest(_))
        ));

        // Non-members cannot write into the conversation.
        assert!(matches!(
            send_message(
                &state,
                stranger,
                &conversation,
                "text",
                Some("hi".into()),
                None
            )
            .await,
            Err(ChatError::NotFound(_))
        ));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_message_pagination_and_conversation_list(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        let state = test_state(pool).await;
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();

        // Three messages with distinct timestamps.
        for (index, at) in [100_i64, 200, 300].iter().enumerate() {
            repository::insert_message(
                &state.db,
                &format!("message-{index}"),
                &conversation,
                &a.to_string(),
                "text",
                Some(&format!("msg {index}")),
                None,
                *at,
            )
            .await
            .unwrap();
        }

        // Repository-level page: newest first, cursor walks to older messages.
        let newest = repository::list_messages_page(&state.db, &conversation, None, 2)
            .await
            .unwrap();
        assert_eq!(newest.len(), 2);
        assert_eq!(newest[0].created_at, 300);
        assert_eq!(newest[1].created_at, 200);

        let cursor = (newest[1].created_at, newest[1].id.as_str());
        let older = repository::list_messages_page(&state.db, &conversation, Some(cursor), 2)
            .await
            .unwrap();
        assert_eq!(older.len(), 1);
        assert_eq!(older[0].created_at, 100);

        // Service-level page (chronological, opaque cursor string).
        let page = list_messages(&state, b, &conversation, None).await.unwrap();
        assert_eq!(page.messages.len(), 3);
        assert!(
            page.next_cursor.is_none(),
            "single short page has no cursor"
        );
        assert_eq!(page.messages[0].created_at, 100);
        assert_eq!(page.messages[2].created_at, 300);

        let middle = &page.messages[1];
        let older_page = list_messages(
            &state,
            b,
            &conversation,
            Some(format_cursor(middle.created_at, &middle.id)),
        )
        .await
        .unwrap();
        assert_eq!(older_page.messages.len(), 1);
        assert_eq!(older_page.messages[0].created_at, 100);

        // Conversation list: peer profile, last message and unread count.
        let list_b = list_conversations(&state, b).await.unwrap();
        assert_eq!(list_b.len(), 1);
        assert_eq!(list_b[0].peer.id, a.to_string());
        assert_eq!(list_b[0].peer.display_name, "Alice");
        assert_eq!(list_b[0].last_message.as_ref().unwrap().created_at, 300);
        assert_eq!(list_b[0].unread_count, 3);

        mark_read(&state, b, "message-2").await.unwrap();
        let list_b = list_conversations(&state, b).await.unwrap();
        assert_eq!(list_b[0].unread_count, 2);

        // Sender side: own messages are never unread.
        let list_a = list_conversations(&state, a).await.unwrap();
        assert_eq!(list_a[0].unread_count, 0);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_handle_client_frame_pong_and_errors(pool: SqlitePool) {
        let a = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        let state = test_state(pool).await;
        let mut rx = state.chat_hub.subscribe(a);

        handle_client_frame(&state, a, ClientFrame::Ping).await;
        assert!(matches!(recv_frame(&mut rx).await, ServerFrame::Pong));

        handle_client_frame(
            &state,
            a,
            ClientFrame::Read {
                message_id: Uuid::new_v4().to_string(),
            },
        )
        .await;
        match recv_frame(&mut rx).await {
            ServerFrame::Error { code, .. } => assert_eq!(code, "not_found"),
            other => panic!("expected error frame, got {other:?}"),
        }
    }

    /// Seeds (or updates) the DM policy row of a test user.
    async fn seed_dm_policy(pool: &SqlitePool, user: Uuid, policy: &str) {
        sqlx::query!(
            r#"
            INSERT INTO user_settings (user_id, dm_policy, updated_at)
            VALUES (?, ?, 0)
            ON CONFLICT(user_id) DO UPDATE SET dm_policy = excluded.dm_policy
            "#,
            user.to_string(),
            policy,
        )
        .execute(pool)
        .await
        .expect("failed to seed dm policy");
    }

    /// Seeds a friendship row for the canonical pair of two users.
    async fn seed_friendship(pool: &SqlitePool, a: Uuid, b: Uuid, status: &str) {
        let (low, high) = if a < b { (a, b) } else { (b, a) };
        sqlx::query!(
            r#"
            INSERT INTO friendships (user_low, user_high, status, requested_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, 0, 0)
            "#,
            low.to_string(),
            high.to_string(),
            status,
            low.to_string(),
        )
        .execute(pool)
        .await
        .expect("failed to seed friendship");
    }

    /// Updates the status of an existing friendship for the canonical pair.
    async fn set_friendship_status(pool: &SqlitePool, a: Uuid, b: Uuid, status: &str) {
        let (low, high) = if a < b { (a, b) } else { (b, a) };
        sqlx::query!(
            r#"
            UPDATE friendships
            SET status = ?
            WHERE user_low = ? AND user_high = ?
            "#,
            status,
            low.to_string(),
            high.to_string(),
        )
        .execute(pool)
        .await
        .expect("failed to update friendship");
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_unread_total_counts_missing_and_unread_receipts(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        let state = test_state(pool).await;
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();

        let first = send_message(&state, a, &conversation, "text", Some("one".into()), None)
            .await
            .unwrap();
        let second = send_message(&state, a, &conversation, "text", Some("two".into()), None)
            .await
            .unwrap();

        assert_eq!(unread_total(&state, b).await.unwrap(), 2);
        assert_eq!(
            unread_total(&state, a).await.unwrap(),
            0,
            "own messages are never unread"
        );

        mark_read(&state, b, &first.id).await.unwrap();
        assert_eq!(unread_total(&state, b).await.unwrap(), 1);

        // A missing receipt row still counts as unread (defensive contract).
        sqlx::query!(
            "DELETE FROM message_receipts WHERE message_id = ? AND user_id = ?",
            second.id,
            b.to_string(),
        )
        .execute(&state.db)
        .await
        .unwrap();
        assert_eq!(unread_total(&state, b).await.unwrap(), 1);
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_get_conversation_returns_dto_for_members_only(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let stranger = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        seed_user(&pool, stranger, "Eve").await;
        let state = test_state(pool).await;
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();
        send_message(&state, a, &conversation, "text", Some("hey".into()), None)
            .await
            .unwrap();

        let dto = get_conversation(&state, b, &conversation).await.unwrap();
        assert_eq!(dto.id, conversation);
        assert_eq!(dto.peer.id, a.to_string());
        assert_eq!(dto.unread_count, 1);
        assert_eq!(
            dto.last_message.as_ref().unwrap().body.as_deref(),
            Some("hey")
        );

        // Non-members and unknown ids are indistinguishable (404).
        assert!(matches!(
            get_conversation(&state, stranger, &conversation).await,
            Err(ChatError::NotFound(_))
        ));
        assert!(matches!(
            get_conversation(&state, b, "not-a-conversation").await,
            Err(ChatError::NotFound(_))
        ));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_dm_policy_enforcement(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let c = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        seed_user(&pool, c, "Carol").await;
        let state = test_state(pool).await;

        // Default (no settings row) = everyone.
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();

        // `nobody` blocks new conversations with the exact contract message.
        seed_dm_policy(&state.db, b, "nobody").await;
        match create_or_get_conversation(&state, c, b).await {
            Err(ChatError::Forbidden(message)) => {
                assert_eq!(message, "This user does not accept messages")
            }
            other => panic!("expected forbidden, got {other:?}"),
        }

        // The existing conversation between a and b stays usable (Bestandsschutz).
        assert_eq!(
            create_or_get_conversation(&state, a, b).await.unwrap(),
            conversation
        );

        // `friends` without an accepted friendship blocks (and the message differs).
        seed_dm_policy(&state.db, b, "friends").await;
        match create_or_get_conversation(&state, c, b).await {
            Err(ChatError::Forbidden(message)) => {
                assert_eq!(message, "This user only accepts messages from friends")
            }
            other => panic!("expected forbidden, got {other:?}"),
        }

        // A pending request is not enough.
        seed_friendship(&state.db, c, b, "pending").await;
        assert!(matches!(
            create_or_get_conversation(&state, c, b).await,
            Err(ChatError::Forbidden(_))
        ));

        // An accepted friendship unblocks the new conversation.
        set_friendship_status(&state.db, c, b, "accepted").await;
        let allowed = create_or_get_conversation(&state, c, b).await.unwrap();
        assert!(!allowed.is_empty());

        // Even after the policy flips back to `nobody`, the new conversation
        // remains usable for both directions.
        seed_dm_policy(&state.db, b, "nobody").await;
        assert_eq!(
            create_or_get_conversation(&state, b, c).await.unwrap(),
            allowed
        );
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_conversations_changed_frames(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        let state = test_state(pool).await;
        let mut rx_a = state.chat_hub.subscribe(a);
        let mut rx_b = state.chat_hub.subscribe(b);

        // Creating a new conversation hints both members to refresh their lists.
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();
        assert!(matches!(
            recv_frame(&mut rx_a).await,
            ServerFrame::ConversationsChanged
        ));
        assert!(matches!(
            recv_frame(&mut rx_b).await,
            ServerFrame::ConversationsChanged
        ));

        // Reusing the existing conversation stays silent.
        assert_eq!(
            create_or_get_conversation(&state, b, a).await.unwrap(),
            conversation
        );
        assert!(
            tokio::time::timeout(Duration::from_millis(150), rx_a.recv())
                .await
                .is_err(),
            "no list hint expected for an existing conversation"
        );

        // A new message notifies both members: message frame first, then the
        // additive list hint (existing frames unchanged).
        let message = send_message(&state, a, &conversation, "text", Some("hi".into()), None)
            .await
            .unwrap();
        expect_message_frame(&mut rx_a, &message.id).await;
        assert!(matches!(
            recv_frame(&mut rx_a).await,
            ServerFrame::ConversationsChanged
        ));
        expect_message_frame(&mut rx_b, &message.id).await;
        assert!(matches!(
            recv_frame(&mut rx_b).await,
            ServerFrame::ConversationsChanged
        ));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_text_body_limit_is_8192_chars(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        let state = test_state(pool).await;
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();

        // Exactly at the limit passes …
        let at_limit = "a".repeat(MAX_MESSAGE_CHARS);
        let message = send_message(
            &state,
            a,
            &conversation,
            "text",
            Some(at_limit.clone()),
            None,
        )
        .await
        .expect("body at the character limit is accepted");
        assert_eq!(message.body.as_deref(), Some(at_limit.as_str()));

        // … one character more is rejected (no row is written).
        let over_limit = "a".repeat(MAX_MESSAGE_CHARS + 1);
        let result = send_message(&state, a, &conversation, "text", Some(over_limit), None).await;
        match result {
            Err(ChatError::BadRequest(reason)) => {
                assert!(
                    reason.contains("8192"),
                    "rejection reason names the limit: {reason}"
                );
            }
            other => panic!("expected bad_request, got {other:?}"),
        }
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE conversation_id = ?")
                .bind(&conversation)
                .fetch_one(&state.db)
                .await
                .unwrap();
        assert_eq!(count, 1, "rejected messages must not be persisted");

        // The limit counts characters, not bytes (multibyte-safe).
        let multibyte = "🦀".repeat(MAX_MESSAGE_CHARS);
        let message = send_message(
            &state,
            a,
            &conversation,
            "text",
            Some(multibyte.clone()),
            None,
        )
        .await
        .expect("multibyte bodies count characters");
        assert_eq!(message.body.as_deref(), Some(multibyte.as_str()));
    }

    /// Wave 3: bodies are opaque. An `enc:v1:…` envelope is stored and
    /// fanned out **byte-identically** through the WebSocket handler path and
    /// the shared service path the REST handler uses.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_message_body_is_opaque_and_unchanged(pool: SqlitePool) {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        seed_user(&pool, a, "Alice").await;
        seed_user(&pool, b, "Bob").await;
        let state = test_state(pool).await;
        let conversation = create_or_get_conversation(&state, a, b).await.unwrap();

        // Realistic envelope shape (base64url segments only).
        let envelope = format!(
            "enc:v1:{}:{}:{}",
            "A".repeat(86),
            "B".repeat(16),
            "C".repeat(600)
        );

        // WebSocket path: `ClientFrame::Send` → `handle_client_frame`.
        let mut rx_b = state.chat_hub.subscribe(b);
        handle_client_frame(
            &state,
            a,
            ClientFrame::Send {
                conversation_id: conversation.clone(),
                kind: "text".to_string(),
                body: Some(envelope.clone()),
                video_id: None,
            },
        )
        .await;
        let frame = recv_frame(&mut rx_b).await;
        let ws_message = match frame {
            ServerFrame::Message { message } => message,
            other => panic!("expected message frame, got {other:?}"),
        };
        assert_eq!(
            ws_message.body.as_deref(),
            Some(envelope.as_str()),
            "the WS frame carries the envelope unchanged"
        );

        // REST path: `handler::post_message` delegates to `send_message`.
        let rest_message = send_message(
            &state,
            a,
            &conversation,
            "text",
            Some(envelope.clone()),
            None,
        )
        .await
        .expect("REST send accepts the envelope");
        assert_eq!(rest_message.body.as_deref(), Some(envelope.as_str()));

        // Persisted rows are identical to what the sender submitted (the
        // server never rewrites, trims or re-encodes message bodies).
        for id in [ws_message.id, rest_message.id] {
            let stored = repository::load_message(&state.db, &id)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(stored.body.as_deref(), Some(envelope.as_str()));
        }
    }
}

//! Chat business logic shared by the REST handlers and the WebSocket loop.
//!
//! Receipt semantics (frozen contract): every message creates an undelivered
//! receipt row for each non-sender member. `delivered` fills `delivered_at`,
//! `read` fills `read_at` and implies delivery. When a user connects, all of
//! their undelivered messages are pushed and the senders get a `delivered`
//! receipt (catch-up for offline delivery).

mod conversations;
mod dispatch;
mod fanout;
mod messages;
mod receipts;

pub use conversations::*;
pub use dispatch::*;
pub use fanout::*;
pub use messages::*;
pub use receipts::*;

use uuid::Uuid;

use super::error::ChatError;
use super::repository::{self, MESSAGE_PAGE_SIZE};
use super::types::{
    ClientFrame, ConversationDto, MAX_MESSAGE_CHARS, MessageDto, MessagesPage, ReceiptStatus,
    ServerFrame,
};
use crate::core::config::AppState;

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

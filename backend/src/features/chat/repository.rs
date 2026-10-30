//! SQL access for the chat feature (conversations, messages, receipts).

use sqlx::SqlitePool;
use uuid::Uuid;

use super::types::{MessageDto, ReceiptInfo, VideoInfo};
use crate::features::content::types::VideoAuthor;

/// Number of messages returned per page by the messages endpoint.
pub const MESSAGE_PAGE_SIZE: i64 = 50;

/// Row shape of `messages` joined with its video info and the recipient receipt.
#[derive(Debug, Clone)]
pub struct MessageRow {
    pub id: String,
    pub conversation_id: String,
    pub sender_id: String,
    pub kind: String,
    pub body: Option<String>,
    pub video_id: Option<String>,
    pub created_at: i64,
    pub video_title: Option<String>,
    pub video_thumbnail_url: Option<String>,
    pub receipt_delivered_at: Option<i64>,
    pub receipt_read_at: Option<i64>,
}

impl MessageRow {
    pub fn into_dto(self) -> MessageDto {
        let video = self.video_id.map(|id| VideoInfo {
            id,
            title: self.video_title.unwrap_or_default(),
            thumbnail_url: self.video_thumbnail_url,
        });

        MessageDto {
            id: self.id,
            conversation_id: self.conversation_id,
            sender_id: self.sender_id,
            kind: self.kind,
            body: self.body,
            video,
            created_at: self.created_at,
            receipt: ReceiptInfo {
                delivered_at: self.receipt_delivered_at,
                read_at: self.receipt_read_at,
            },
        }
    }
}

/// Row of `conversations` the user is a member of.
#[derive(Debug, Clone)]
pub struct ConversationRow {
    pub id: String,
    pub created_at: i64,
}

/// `true` when `user_id` is a member of `conversation_id`.
pub async fn is_member(
    pool: &SqlitePool,
    conversation_id: &str,
    user_id: &str,
) -> Result<bool, sqlx::Error> {
    let count = sqlx::query_scalar!(
        r#"
        SELECT COUNT(*) AS "count!"
        FROM conversation_members
        WHERE conversation_id = ? AND user_id = ?
        "#,
        conversation_id,
        user_id,
    )
    .fetch_one(pool)
    .await?;

    Ok(count > 0)
}

/// All member ids of a conversation (used for WebSocket fan-out).
pub async fn conversation_member_ids(
    pool: &SqlitePool,
    conversation_id: &str,
) -> Result<Vec<Uuid>, sqlx::Error> {
    let rows = sqlx::query_scalar!(
        r#"
        SELECT user_id AS "user_id!"
        FROM conversation_members
        WHERE conversation_id = ?
        "#,
        conversation_id,
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .filter_map(|id| Uuid::parse_str(&id).ok())
        .collect())
}

/// Loads a message (with video info and recipient receipt) by id.
pub async fn load_message(
    pool: &SqlitePool,
    message_id: &str,
) -> Result<Option<MessageRow>, sqlx::Error> {
    sqlx::query_as!(
        MessageRow,
        r#"
        SELECT
            m.id AS "id!",
            m.conversation_id AS "conversation_id!",
            m.sender_id AS "sender_id!",
            m.kind AS "kind!",
            m.body,
            m.video_id,
            m.created_at AS "created_at!",
            v.title AS video_title,
            v.thumbnail_url AS video_thumbnail_url,
            r.delivered_at AS receipt_delivered_at,
            r.read_at AS receipt_read_at
        FROM messages m
        LEFT JOIN videos v ON v.id = m.video_id
        LEFT JOIN message_receipts r ON r.message_id = m.id AND r.user_id <> m.sender_id
        WHERE m.id = ?
        LIMIT 1
        "#,
        message_id,
    )
    .fetch_optional(pool)
    .await
}

/// Loads one page of messages of a conversation, newest first.
///
/// `cursor` is the `(created_at, message_id)` of the oldest already loaded
/// message; rows strictly older than the cursor are returned.
pub async fn list_messages_page(
    pool: &SqlitePool,
    conversation_id: &str,
    cursor: Option<(i64, &str)>,
    limit: i64,
) -> Result<Vec<MessageRow>, sqlx::Error> {
    let (cursor_at, cursor_id) = match cursor {
        Some((at, id)) => (Some(at), Some(id)),
        None => (None, None),
    };

    sqlx::query_as!(
        MessageRow,
        r#"
        SELECT
            m.id AS "id!",
            m.conversation_id AS "conversation_id!",
            m.sender_id AS "sender_id!",
            m.kind AS "kind!",
            m.body,
            m.video_id,
            m.created_at AS "created_at!",
            v.title AS video_title,
            v.thumbnail_url AS video_thumbnail_url,
            r.delivered_at AS receipt_delivered_at,
            r.read_at AS receipt_read_at
        FROM messages m
        LEFT JOIN videos v ON v.id = m.video_id
        LEFT JOIN message_receipts r ON r.message_id = m.id AND r.user_id <> m.sender_id
        WHERE m.conversation_id = ?
          AND (? IS NULL OR m.created_at < ? OR (m.created_at = ? AND m.id < ?))
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ?
        "#,
        conversation_id,
        cursor_at,
        cursor_at,
        cursor_at,
        cursor_id,
        limit,
    )
    .fetch_all(pool)
    .await
}

/// Inserts a message and the initial (undelivered) receipt rows for all other members.
#[allow(clippy::too_many_arguments)]
pub async fn insert_message(
    pool: &SqlitePool,
    id: &str,
    conversation_id: &str,
    sender_id: &str,
    kind: &str,
    body: Option<&str>,
    video_id: Option<&str>,
    created_at: i64,
) -> Result<(), sqlx::Error> {
    let mut tx = crate::core::db::begin_write(pool).await?;

    sqlx::query!(
        r#"
        INSERT INTO messages (id, conversation_id, sender_id, kind, body, video_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        "#,
        id,
        conversation_id,
        sender_id,
        kind,
        body,
        video_id,
        created_at,
    )
    .execute(&mut *tx)
    .await?;

    sqlx::query!(
        r#"
        INSERT INTO message_receipts (message_id, user_id)
        SELECT ?, user_id
        FROM conversation_members
        WHERE conversation_id = ? AND user_id <> ?
        "#,
        id,
        conversation_id,
        sender_id,
    )
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(())
}

/// Marks a message as delivered for `user_id` (keeps an earlier timestamp).
pub async fn mark_receipt_delivered(
    pool: &SqlitePool,
    message_id: &str,
    user_id: &str,
    now: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
        VALUES (?, ?, ?, NULL)
        ON CONFLICT(message_id, user_id) DO UPDATE SET
            delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at)
        "#,
        message_id,
        user_id,
        now,
    )
    .execute(pool)
    .await?;

    Ok(())
}

/// Marks a message as read for `user_id` (implies delivered, keeps first timestamps).
pub async fn mark_receipt_read(
    pool: &SqlitePool,
    message_id: &str,
    user_id: &str,
    now: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(message_id, user_id) DO UPDATE SET
            delivered_at = COALESCE(message_receipts.delivered_at, excluded.delivered_at),
            read_at = COALESCE(message_receipts.read_at, excluded.read_at)
        "#,
        message_id,
        user_id,
        now,
        now,
    )
    .execute(pool)
    .await?;

    Ok(())
}

/// Ids of messages the user has not received yet (`delivered_at IS NULL` or missing receipt).
pub async fn pending_message_ids(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query_scalar!(
        r#"
        SELECT m.id AS "id!"
        FROM messages m
        JOIN conversation_members cm
          ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
        LEFT JOIN message_receipts r
          ON r.message_id = m.id AND r.user_id = ?
        WHERE m.sender_id <> ?
          AND r.delivered_at IS NULL
        ORDER BY m.created_at ASC, m.id ASC
        "#,
        user_id,
        user_id,
        user_id,
    )
    .fetch_all(pool)
    .await
}

/// `true` when the video exists (message validation).
pub async fn video_exists(pool: &SqlitePool, video_id: &str) -> Result<bool, sqlx::Error> {
    let count = sqlx::query_scalar!(
        r#"
        SELECT COUNT(*) AS "count!"
        FROM videos
        WHERE id = ?
        "#,
        video_id,
    )
    .fetch_one(pool)
    .await?;

    Ok(count > 0)
}

/// `true` when the user exists (conversation target validation).
pub async fn user_exists(pool: &SqlitePool, user_id: &str) -> Result<bool, sqlx::Error> {
    let count = sqlx::query_scalar!(
        r#"
        SELECT COUNT(*) AS "count!"
        FROM users
        WHERE id = ?
        "#,
        user_id,
    )
    .fetch_one(pool)
    .await?;

    Ok(count > 0)
}

/// Loads the existing 1:1 conversation between two users, if any.
pub async fn find_1to1_conversation(
    pool: &SqlitePool,
    user_a: &str,
    user_b: &str,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar!(
        r#"
        SELECT c.id AS "id!"
        FROM conversations c
        JOIN conversation_members a ON a.conversation_id = c.id AND a.user_id = ?
        JOIN conversation_members b ON b.conversation_id = c.id AND b.user_id = ?
        WHERE (
            SELECT COUNT(*) FROM conversation_members m WHERE m.conversation_id = c.id
        ) = 2
        LIMIT 1
        "#,
        user_a,
        user_b,
    )
    .fetch_optional(pool)
    .await
}

/// Creates a conversation with exactly two members.
pub async fn create_conversation(
    pool: &SqlitePool,
    user_a: &str,
    user_b: &str,
) -> Result<String, sqlx::Error> {
    let id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();

    let mut tx = crate::core::db::begin_write(pool).await?;

    sqlx::query!(
        r#"
        INSERT INTO conversations (id, created_at)
        VALUES (?, ?)
        "#,
        id,
        now,
    )
    .execute(&mut *tx)
    .await?;

    sqlx::query!(
        r#"
        INSERT INTO conversation_members (conversation_id, user_id, joined_at)
        VALUES (?, ?, ?), (?, ?, ?)
        "#,
        id,
        user_a,
        now,
        id,
        user_b,
        now,
    )
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(id)
}

/// All conversations the user is a member of, newest first.
pub async fn user_conversations(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<Vec<ConversationRow>, sqlx::Error> {
    sqlx::query_as!(
        ConversationRow,
        r#"
        SELECT c.id AS "id!", c.created_at AS "created_at!"
        FROM conversations c
        JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
        ORDER BY c.created_at DESC
        "#,
        user_id,
    )
    .fetch_all(pool)
    .await
}

/// The other member of a 1:1 conversation as a public author profile.
pub async fn conversation_peer(
    pool: &SqlitePool,
    conversation_id: &str,
    user_id: &str,
) -> Result<Option<VideoAuthor>, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT
            u.id AS "id!",
            u.username,
            u.name AS "display_name!",
            u.picture_url AS avatar_url
        FROM conversation_members cm
        JOIN users u ON u.id = cm.user_id
        WHERE cm.conversation_id = ? AND cm.user_id <> ?
        ORDER BY cm.joined_at ASC
        LIMIT 1
        "#,
        conversation_id,
        user_id,
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| VideoAuthor {
        id: row.id,
        username: row.username,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
        // No viewer-follow context is resolved for chat peers (same as the
        // plain feed listing), so the flag stays unknown (`None`).
        is_following: None,
    }))
}

/// Id of the newest message of a conversation, if any.
pub async fn last_message_id(
    pool: &SqlitePool,
    conversation_id: &str,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar!(
        r#"
        SELECT m.id AS "id!"
        FROM messages m
        WHERE m.conversation_id = ?
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT 1
        "#,
        conversation_id,
    )
    .fetch_optional(pool)
    .await
}

/// Number of messages in the conversation the user has not read yet.
pub async fn unread_count(
    pool: &SqlitePool,
    conversation_id: &str,
    user_id: &str,
) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar!(
        r#"
        SELECT COUNT(*) AS "count!"
        FROM messages m
        WHERE m.conversation_id = ?
          AND m.sender_id <> ?
          AND NOT EXISTS (
              SELECT 1 FROM message_receipts r
              WHERE r.message_id = m.id AND r.user_id = ? AND r.read_at IS NOT NULL
          )
        "#,
        conversation_id,
        user_id,
        user_id,
    )
    .fetch_one(pool)
    .await
}

/// Total number of unread messages of a user across all of their conversations
/// (wave-2 `GET /api/chat/unread`).
///
/// Unread means the message was sent by someone else and the user's receipt
/// has `read_at IS NULL` **or** the receipt row is missing entirely (the
/// `LEFT JOIN` yields `NULL` for absent rows, so both cases count).
pub async fn total_unread_count(pool: &SqlitePool, user_id: &str) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar!(
        r#"
        SELECT COUNT(*) AS "count!"
        FROM messages m
        JOIN conversation_members cm
          ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
        LEFT JOIN message_receipts r
          ON r.message_id = m.id AND r.user_id = ?
        WHERE m.sender_id <> ?
          AND r.read_at IS NULL
        "#,
        user_id,
        user_id,
        user_id,
    )
    .fetch_one(pool)
    .await
}

/// DM policy of a user (`user_settings.dm_policy`).
///
/// Users who never opened the settings screen have no row; the missing row
/// defaults to `everyone` (the wave-2 schema default), so they stay reachable.
pub async fn dm_policy(pool: &SqlitePool, user_id: &str) -> Result<String, sqlx::Error> {
    let policy = sqlx::query_scalar!(
        r#"
        SELECT dm_policy AS "dm_policy!"
        FROM user_settings
        WHERE user_id = ?
        "#,
        user_id,
    )
    .fetch_optional(pool)
    .await?;

    Ok(policy.unwrap_or_else(|| "everyone".to_string()))
}

/// `true` when the two users have an **accepted** friendship.
///
/// `friendships` stores the canonical pair (`user_low < user_high`), so the
/// caller may pass the two ids in any order.
pub async fn accepted_friendship_exists(
    pool: &SqlitePool,
    user_a: &str,
    user_b: &str,
) -> Result<bool, sqlx::Error> {
    let (user_low, user_high) = if user_a < user_b {
        (user_a, user_b)
    } else {
        (user_b, user_a)
    };

    let count = sqlx::query_scalar!(
        r#"
        SELECT COUNT(*) AS "count!"
        FROM friendships
        WHERE user_low = ? AND user_high = ? AND status = 'accepted'
        "#,
        user_low,
        user_high,
    )
    .fetch_one(pool)
    .await?;

    Ok(count > 0)
}

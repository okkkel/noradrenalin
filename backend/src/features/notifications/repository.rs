//! Database access of the notifications feature.

use sqlx::SqlitePool;
use uuid::Uuid;

/// Cursor of the notification list: `(created_at, id)` of the last item.
#[derive(Debug, Clone, Copy)]
pub struct NotificationCursor<'a> {
    pub created_at: i64,
    pub id: &'a str,
}

/// Database row of one notification plus its optional actor profile.
#[derive(Debug, Clone)]
pub struct NotificationRow {
    pub id: String,
    pub kind: String,
    pub actor_id: Option<String>,
    pub actor_name: Option<String>,
    pub actor_username: Option<String>,
    pub actor_avatar_url: Option<String>,
    pub video_id: Option<String>,
    pub comment_id: Option<String>,
    pub conversation_id: Option<String>,
    pub read_at: Option<i64>,
    pub created_at: i64,
}

/// Inserts one notification for `user_id`.
///
/// `actor_id` is `None` for system notifications. The caller is responsible for
/// skipping self-notifications and for treating failures as non-fatal.
#[allow(clippy::too_many_arguments)]
pub async fn insert_notification(
    pool: &SqlitePool,
    user_id: &str,
    actor_id: Option<&str>,
    kind: &str,
    video_id: Option<&str>,
    comment_id: Option<&str>,
    conversation_id: Option<&str>,
) -> Result<(), sqlx::Error> {
    let id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();

    sqlx::query!(
        r#"
        INSERT INTO notifications
            (id, user_id, actor_id, kind, video_id, comment_id, conversation_id, read_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
        "#,
        id,
        user_id,
        actor_id,
        kind,
        video_id,
        comment_id,
        conversation_id,
        now
    )
    .execute(pool)
    .await?;

    Ok(())
}

/// Lists one recipient's notifications, newest first, with keyset pagination.
///
/// `fetch_limit` is the caller's `limit + 1` look-ahead; the service detects
/// whether another page exists and builds the next cursor from the last row.
pub async fn list_notifications(
    pool: &SqlitePool,
    user_id: &str,
    cursor: Option<NotificationCursor<'_>>,
    fetch_limit: i64,
) -> Result<Vec<NotificationRow>, sqlx::Error> {
    let (cursor_created_at, cursor_id) = match cursor {
        Some(cursor) => (Some(cursor.created_at), Some(cursor.id)),
        None => (None, None),
    };

    let rows = sqlx::query!(
        r#"
        SELECT
            n.id as "id!",
            n.kind as "kind!",
            u.id as actor_id,
            u.name as actor_name,
            u.username as actor_username,
            u.picture_url as actor_avatar_url,
            n.video_id,
            n.comment_id,
            n.conversation_id,
            n.read_at,
            n.created_at as "created_at!"
        FROM notifications n
        LEFT JOIN users u ON u.id = n.actor_id
        WHERE n.user_id = ?
          AND (
            ? IS NULL
            OR n.created_at < ?
            OR (n.created_at = ? AND n.id < ?)
          )
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT ?
        "#,
        user_id,
        cursor_created_at,
        cursor_created_at,
        cursor_created_at,
        cursor_id,
        fetch_limit
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| NotificationRow {
            id: row.id,
            kind: row.kind,
            actor_id: row.actor_id,
            actor_name: row.actor_name,
            actor_username: row.actor_username,
            actor_avatar_url: row.actor_avatar_url,
            video_id: row.video_id,
            comment_id: row.comment_id,
            conversation_id: row.conversation_id,
            read_at: row.read_at,
            created_at: row.created_at,
        })
        .collect())
}

/// Number of unread notifications of one recipient.
pub async fn unread_count(pool: &SqlitePool, user_id: &str) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar!(
        r#"SELECT COUNT(*) as "count!: i64" FROM notifications WHERE user_id = ? AND read_at IS NULL"#,
        user_id
    )
    .fetch_one(pool)
    .await
}

/// Marks one notification read. Only rows owned by `user_id` are touched.
///
/// Returns the number of changed rows (0 when the id is unknown, belongs to
/// another user, or was already read).
pub async fn mark_read(pool: &SqlitePool, user_id: &str, id: &str) -> Result<u64, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();
    let changed = sqlx::query!(
        "UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL",
        now,
        id,
        user_id
    )
    .execute(pool)
    .await?
    .rows_affected();

    Ok(changed)
}

/// Marks every unread notification of one recipient read.
pub async fn mark_all_read(pool: &SqlitePool, user_id: &str) -> Result<u64, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();
    let changed = sqlx::query!(
        "UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL",
        now,
        user_id
    )
    .execute(pool)
    .await?
    .rows_affected();

    Ok(changed)
}

/// Creator of a video (`None` when the video does not exist).
pub async fn video_creator(
    pool: &SqlitePool,
    video_id: &str,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar!("SELECT creator_id FROM videos WHERE id = ?", video_id)
        .fetch_optional(pool)
        .await
}

/// Whether @-mention notifications are enabled for a user.
///
/// Defaults to `true` when the user never opened the settings row.
pub async fn mentions_enabled(pool: &SqlitePool, user_id: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar!(
        r#"
        SELECT COALESCE(
            (SELECT notify_mentions FROM user_settings WHERE user_id = ?), 1
        ) as "enabled!: bool"
        "#,
        user_id
    )
    .fetch_one(pool)
    .await
}

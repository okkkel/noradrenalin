use sqlx::{SqliteConnection, SqlitePool};

use crate::core::db::begin_write;
use crate::features::comments::types::{CommentDto, CommentSort};
use crate::features::content::types::VideoAuthor;

/// Cursor for keyset pagination of the comment list.
#[derive(Debug, Clone, Copy)]
pub enum CommentCursor {
    /// `new` sort: exclusive upper bound on `created_at`.
    New { created_at: i64 },
    /// `top` sort: exclusive upper bound on `(like_count, created_at)`.
    Top { like_count: i64, created_at: i64 },
}

/// Database row for one comment plus author info and viewer state.
#[derive(Debug, Clone)]
pub struct CommentRow {
    pub id: String,
    pub video_id: String,
    pub body: String,
    pub image_url: Option<String>,
    pub like_count: i64,
    pub parent_id: Option<String>,
    pub created_at: i64,
    pub replies_count: i64,
    pub author_id: String,
    pub author_name: String,
    pub author_username: Option<String>,
    pub author_picture_url: Option<String>,
    pub liked: bool,
}

impl CommentRow {
    /// Converts the database row into the frozen wire DTO.
    pub fn into_dto(self) -> CommentDto {
        CommentDto {
            id: self.id,
            video_id: self.video_id,
            author: VideoAuthor {
                id: self.author_id,
                username: self.author_username,
                display_name: self.author_name,
                avatar_url: self.author_picture_url,
                is_following: None,
            },
            body: self.body,
            image_url: self.image_url,
            like_count: self.like_count,
            liked: self.liked,
            created_at: format_created_at(self.created_at),
            parent_id: self.parent_id,
            replies_count: self.replies_count,
        }
    }
}

/// Formats a unix timestamp like the feed DTOs (RFC 3339, raw fallback).
fn format_created_at(created_at: i64) -> String {
    chrono::DateTime::from_timestamp(created_at, 0)
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_else(|| created_at.to_string())
}

/// Comment metadata needed for ownership and parent validation.
#[derive(Debug, Clone)]
pub struct CommentMeta {
    pub id: String,
    pub video_id: String,
    pub user_id: String,
    pub status: String,
}

/// Whether `video_id` exists and is visible to `viewer_id`.
///
/// Top-5 private accounts: a video of a `private_account = 1` creator is only
/// visible to the creator itself and approved followers. Unknown videos and
/// locked private videos both resolve to `false`, so the comment endpoints can
/// answer 404 uniformly and never leak comment content of locked videos.
pub async fn video_visible_to(
    pool: &SqlitePool,
    video_id: &str,
    viewer_id: &str,
) -> Result<bool, sqlx::Error> {
    let visible = sqlx::query_scalar!(
        r#"SELECT EXISTS(
            SELECT 1
            FROM videos v
            JOIN users u ON u.id = v.creator_id
            WHERE v.id = ?
              AND (
                COALESCE((
                    SELECT us.private_account FROM user_settings us
                    WHERE us.user_id = u.id
                ), 0) = 0
                OR u.id = ?
                OR EXISTS (
                    SELECT 1 FROM follows f
                    WHERE f.follower_id = ? AND f.following_id = u.id
                )
              )
        ) as "exists!: bool""#,
        video_id,
        viewer_id,
        viewer_id
    )
    .fetch_one(pool)
    .await?;

    Ok(visible)
}

/// Loads ownership/video/status metadata for one comment.
pub async fn find_comment_meta(
    pool: &SqlitePool,
    comment_id: &str,
) -> Result<Option<CommentMeta>, sqlx::Error> {
    let row = sqlx::query!(
        r#"SELECT id as "id!", video_id, user_id, status FROM comments WHERE id = ?"#,
        comment_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| CommentMeta {
        id: row.id,
        video_id: row.video_id,
        user_id: row.user_id,
        status: row.status,
    }))
}

/// Resolves a username to a user id (case-insensitive, `NULL` usernames skipped).
///
/// Used for @-mention resolution. SQLite's `LOWER()` folds ASCII only, so the
/// fast path covers the common case and a Rust-side fold (`to_lowercase`) is
/// the fallback for Unicode usernames such as `jörg`. The fallback scans the
/// users table, which is acceptable at this app's scale and only runs when the
/// fast path misses (unknown mention or a non-ASCII case difference).
pub async fn find_user_id_by_username(
    pool: &SqlitePool,
    username: &str,
) -> Result<Option<String>, sqlx::Error> {
    let id = sqlx::query_scalar!(
        "SELECT id FROM users WHERE username IS NOT NULL AND LOWER(username) = LOWER(?) LIMIT 1",
        username
    )
    .fetch_optional(pool)
    .await?;

    if id.is_some() {
        return Ok(id);
    }

    let candidates = sqlx::query!(
        "SELECT id, username FROM users WHERE username IS NOT NULL"
    )
    .fetch_all(pool)
    .await?;

    let folded = username.to_lowercase();
    for candidate in candidates {
        if let Some(candidate_username) = candidate.username {
            if candidate_username.to_lowercase() == folded {
                return Ok(Some(candidate.id));
            }
        }
    }

    Ok(None)
}

/// Inserts one visible comment row.
#[allow(clippy::too_many_arguments)]
pub async fn insert_comment(
    conn: &mut SqliteConnection,
    id: &str,
    video_id: &str,
    user_id: &str,
    parent_id: Option<&str>,
    body: &str,
    image_url: Option<&str>,
    now: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "INSERT INTO comments (id, video_id, user_id, parent_id, body, image_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        id,
        video_id,
        user_id,
        parent_id,
        body,
        image_url,
        now,
        now
    )
    .execute(&mut *conn)
    .await?;

    Ok(())
}

/// Records one mention; duplicates are ignored (PK `(comment_id, user_id)`).
pub async fn insert_mention_ignore(
    conn: &mut SqliteConnection,
    comment_id: &str,
    mentioned_user_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "INSERT OR IGNORE INTO comment_mentions (comment_id, mentioned_user_id) VALUES (?, ?)",
        comment_id,
        mentioned_user_id
    )
    .execute(&mut *conn)
    .await?;

    Ok(())
}

/// Atomically adjusts `comment_count` on `video_stats` (upsert, clamped at 0).
///
/// `video_stats` is the single source of truth for interaction counters
/// (see `CONTRACTS.md`).
pub async fn bump_comment_count(
    conn: &mut SqliteConnection,
    video_id: &str,
    delta: i64,
    now: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO video_stats (video_id, comment_count, updated_at) VALUES (?, MAX(?, 0), ?)
        ON CONFLICT(video_id) DO UPDATE SET
            comment_count = MAX(comment_count + ?, 0),
            updated_at = ?
        "#,
        video_id,
        delta,
        now,
        delta,
        now
    )
    .execute(&mut *conn)
    .await?;

    Ok(())
}

/// Reads the current `comment_count` (row exists after [`bump_comment_count`]).
pub async fn read_comment_count(
    conn: &mut SqliteConnection,
    video_id: &str,
) -> Result<i64, sqlx::Error> {
    let count = sqlx::query_scalar!(
        "SELECT comment_count FROM video_stats WHERE video_id = ?",
        video_id
    )
    .fetch_one(&mut *conn)
    .await?;

    Ok(count)
}

/// Soft-deletes a visible comment; returns the number of changed rows.
pub async fn soft_delete_comment(
    conn: &mut SqliteConnection,
    comment_id: &str,
    now: i64,
) -> Result<u64, sqlx::Error> {
    let changed = sqlx::query!(
        "UPDATE comments SET status = 'deleted', updated_at = ? WHERE id = ? AND status = 'visible'",
        now,
        comment_id
    )
    .execute(&mut *conn)
    .await?
    .rows_affected();

    Ok(changed)
}

/// Loads one visible comment (author join, viewer `liked`, replies count).
pub async fn fetch_comment_row(
    conn: &mut SqliteConnection,
    comment_id: &str,
    viewer_id: &str,
) -> Result<Option<CommentRow>, sqlx::Error> {
    sqlx::query_as!(
        CommentRow,
        r#"
        SELECT
            c.id as "id!",
            c.video_id,
            c.body,
            c.image_url,
            c.like_count,
            c.parent_id,
            c.created_at,
            u.id as author_id,
            u.name as author_name,
            u.username as author_username,
            u.picture_url as author_picture_url,
            EXISTS(
                SELECT 1 FROM comment_likes cl
                WHERE cl.comment_id = c.id AND cl.user_id = ?
            ) as "liked!: bool",
            (
                SELECT COUNT(*) FROM comments r
                WHERE r.parent_id = c.id AND r.status = 'visible'
            ) as "replies_count!: i64"
        FROM comments c
        JOIN users u ON u.id = c.user_id
        WHERE c.id = ? AND c.status = 'visible'
        "#,
        viewer_id,
        comment_id
    )
    .fetch_optional(&mut *conn)
    .await
}

/// Lists visible comments for a video in `new` or `top` order.
///
/// Returns at most `fetch_limit` rows (the service fetches `limit + 1` to
/// detect whether another page exists). Deleted comments are filtered; replies
/// are returned flat with `parent_id` set (contract: threading is optional,
/// replies carry their parent).
pub async fn list_comments(
    pool: &SqlitePool,
    video_id: &str,
    viewer_id: &str,
    sort: CommentSort,
    cursor: Option<CommentCursor>,
    fetch_limit: i64,
) -> Result<Vec<CommentRow>, sqlx::Error> {
    match sort {
        CommentSort::New => {
            let created_cursor = match cursor {
                Some(CommentCursor::New { created_at }) => Some(created_at),
                _ => None,
            };

            sqlx::query_as!(
                CommentRow,
                r#"
                SELECT
                    c.id as "id!",
                    c.video_id,
                    c.body,
                    c.image_url,
                    c.like_count,
                    c.parent_id,
                    c.created_at,
                    u.id as author_id,
                    u.name as author_name,
                    u.username as author_username,
                    u.picture_url as author_picture_url,
                    EXISTS(
                        SELECT 1 FROM comment_likes cl
                        WHERE cl.comment_id = c.id AND cl.user_id = ?
                    ) as "liked!: bool",
                    (
                        SELECT COUNT(*) FROM comments r
                        WHERE r.parent_id = c.id AND r.status = 'visible'
                    ) as "replies_count!: i64"
                FROM comments c
                JOIN users u ON u.id = c.user_id
                WHERE c.video_id = ? AND c.status = 'visible'
                  AND (? IS NULL OR c.created_at < ?)
                ORDER BY c.created_at DESC, c.id DESC
                LIMIT ?
                "#,
                viewer_id,
                video_id,
                created_cursor,
                created_cursor,
                fetch_limit
            )
            .fetch_all(pool)
            .await
        }
        CommentSort::Top => {
            let (like_cursor, created_cursor) = match cursor {
                Some(CommentCursor::Top {
                    like_count,
                    created_at,
                }) => (Some(like_count), Some(created_at)),
                _ => (None, None),
            };

            sqlx::query_as!(
                CommentRow,
                r#"
                SELECT
                    c.id as "id!",
                    c.video_id,
                    c.body,
                    c.image_url,
                    c.like_count,
                    c.parent_id,
                    c.created_at,
                    u.id as author_id,
                    u.name as author_name,
                    u.username as author_username,
                    u.picture_url as author_picture_url,
                    EXISTS(
                        SELECT 1 FROM comment_likes cl
                        WHERE cl.comment_id = c.id AND cl.user_id = ?
                    ) as "liked!: bool",
                    (
                        SELECT COUNT(*) FROM comments r
                        WHERE r.parent_id = c.id AND r.status = 'visible'
                    ) as "replies_count!: i64"
                FROM comments c
                JOIN users u ON u.id = c.user_id
                WHERE c.video_id = ? AND c.status = 'visible'
                  AND (
                    ? IS NULL
                    OR c.like_count < ?
                    OR (c.like_count = ? AND c.created_at < ?)
                  )
                ORDER BY c.like_count DESC, c.created_at DESC, c.id DESC
                LIMIT ?
                "#,
                viewer_id,
                video_id,
                like_cursor,
                like_cursor,
                created_cursor,
                created_cursor,
                fetch_limit
            )
            .fetch_all(pool)
            .await
        }
    }
}

/// Idempotently toggles one viewer's like on a visible comment.
///
/// Returns `(like_count, liked)` after the operation, or `None` when the
/// comment does not exist / is deleted. Likes are not allowed on deleted
/// comments.
pub async fn set_comment_like(
    pool: &SqlitePool,
    comment_id: &str,
    user_id: &str,
    active: bool,
) -> Result<Option<(i64, bool)>, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();
    let mut tx = begin_write(pool).await?;

    let visible = sqlx::query!(
        r#"SELECT EXISTS(
            SELECT 1 FROM comments WHERE id = ? AND status = 'visible'
        ) as "exists!: bool""#,
        comment_id
    )
    .fetch_one(&mut *tx)
    .await?
    .exists;

    if !visible {
        return Ok(None);
    }

    if active {
        let inserted = sqlx::query!(
            "INSERT OR IGNORE INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)",
            comment_id,
            user_id,
            now
        )
        .execute(&mut *tx)
        .await?
        .rows_affected();

        if inserted > 0 {
            sqlx::query!(
                "UPDATE comments SET like_count = like_count + 1 WHERE id = ?",
                comment_id
            )
            .execute(&mut *tx)
            .await?;
        }
    } else {
        let removed = sqlx::query!(
            "DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?",
            comment_id,
            user_id
        )
        .execute(&mut *tx)
        .await?
        .rows_affected();

        if removed > 0 {
            sqlx::query!(
                "UPDATE comments SET like_count = MAX(like_count - 1, 0) WHERE id = ?",
                comment_id
            )
            .execute(&mut *tx)
            .await?;
        }
    }

    let like_count = sqlx::query_scalar!(
        "SELECT like_count FROM comments WHERE id = ?",
        comment_id
    )
    .fetch_one(&mut *tx)
    .await?;

    let liked = sqlx::query!(
        r#"SELECT EXISTS(
            SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ?
        ) as "exists!: bool""#,
        comment_id,
        user_id
    )
    .fetch_one(&mut *tx)
    .await?
    .exists;

    tx.commit().await?;

    Ok(Some((like_count, liked)))
}

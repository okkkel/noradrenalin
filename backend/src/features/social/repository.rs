use sqlx::SqlitePool;
use tracing::{debug, instrument};

use crate::features::content::types::VideoAuthor;
use crate::features::social::types::{FollowRequestItem, FriendRequestItem, UserSearchItem};
use crate::features::users::types::FollowStatus;

/// One entry of the followers/following list: the profile mini plus the
/// keyset column (`follows.created_at`) needed to build the page cursor.
#[derive(Debug)]
pub struct FollowListEntry {
    pub id: String,
    pub username: Option<String>,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub is_following: bool,
    pub created_at: i64,
}

impl FollowListEntry {
    pub fn into_author(self) -> VideoAuthor {
        VideoAuthor {
            id: self.id,
            username: self.username,
            display_name: self.display_name,
            avatar_url: self.avatar_url,
            is_following: Some(self.is_following),
        }
    }
}

/// The state of a friendship row, as far as the service layer needs it.
#[derive(Debug)]
pub struct FriendshipRow {
    pub status: String,
    pub requested_by: String,
}

/// Returns whether an **active** user row exists (soft-deleted rows answer
/// `false`, matching the 404 semantics of `GET /api/users/{id}`).
#[instrument(skip(pool))]
pub async fn user_exists(pool: &SqlitePool, user_id: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar!(
        r#"SELECT EXISTS(SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL) as "exists!: bool""#,
        user_id
    )
    .fetch_one(pool)
    .await
}

/// Creates a follow edge; a no-op when it already exists (idempotent).
///
/// Top-5: a pending follow request for the same direction is resolved to
/// `accepted` (direct follow wins when the target is public / became public).
#[instrument(skip(pool))]
pub async fn follow(
    pool: &SqlitePool,
    follower_id: &str,
    following_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT OR IGNORE INTO follows (follower_id, following_id, created_at)
        VALUES (?, ?, CAST(strftime('%s','now') AS INTEGER))
        "#,
        follower_id,
        following_id
    )
    .execute(pool)
    .await?;

    sqlx::query!(
        r#"
        UPDATE follow_requests
        SET status = 'accepted', updated_at = CAST(strftime('%s','now') AS INTEGER)
        WHERE requester_id = ? AND target_id = ? AND status = 'pending'
        "#,
        follower_id,
        following_id
    )
    .execute(pool)
    .await?;

    Ok(())
}

/// Removes a follow edge; a no-op when it does not exist (idempotent).
#[instrument(skip(pool))]
pub async fn unfollow(
    pool: &SqlitePool,
    follower_id: &str,
    following_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "DELETE FROM follows WHERE follower_id = ? AND following_id = ?",
        follower_id,
        following_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Number of users following `user_id`.
#[instrument(skip(pool))]
pub async fn count_followers(pool: &SqlitePool, user_id: &str) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar!(
        "SELECT COUNT(*) FROM follows WHERE following_id = ?",
        user_id
    )
    .fetch_one(pool)
    .await
}

/// Whether `follower_id` has an approved follow edge towards `following_id`.
#[instrument(skip(pool))]
pub async fn is_following(
    pool: &SqlitePool,
    follower_id: &str,
    following_id: &str,
) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar!(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?
        ) as "exists!: bool"
        "#,
        follower_id,
        following_id
    )
    .fetch_one(pool)
    .await
}

/// Whether the target account has `private_account` enabled (default `false`
/// when the user never opened the settings row).
#[instrument(skip(pool))]
pub async fn private_account_enabled(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar!(
        r#"
        SELECT COALESCE(
            (SELECT private_account FROM user_settings WHERE user_id = ?), 0
        ) as "private!: bool"
        "#,
        user_id
    )
    .fetch_one(pool)
    .await
}

/// Viewer-relative follow state of `target_id`, one query for all three edges.
#[instrument(skip(pool))]
pub async fn follow_status(
    pool: &SqlitePool,
    viewer_id: &str,
    target_id: &str,
) -> Result<FollowStatus, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT
            EXISTS(
                SELECT 1 FROM follows
                WHERE follower_id = ? AND following_id = ?
            ) as "following!: bool",
            EXISTS(
                SELECT 1 FROM follow_requests
                WHERE requester_id = ? AND target_id = ? AND status = 'pending'
            ) as "requested!: bool",
            EXISTS(
                SELECT 1 FROM follow_requests
                WHERE requester_id = ? AND target_id = ? AND status = 'pending'
            ) as "incoming!: bool"
        "#,
        viewer_id,
        target_id,
        viewer_id,
        target_id,
        target_id,
        viewer_id
    )
    .fetch_one(pool)
    .await?;

    Ok(if row.following {
        FollowStatus::Following
    } else if row.requested {
        FollowStatus::Requested
    } else if row.incoming {
        FollowStatus::Incoming
    } else {
        FollowStatus::None
    })
}

/// Stored state of a directed follow request.
#[derive(Debug)]
pub struct FollowRequestRow {
    pub status: String,
}

/// Loads the follow request row for a directed pair, if any.
#[instrument(skip(pool))]
pub async fn find_follow_request(
    pool: &SqlitePool,
    requester_id: &str,
    target_id: &str,
) -> Result<Option<FollowRequestRow>, sqlx::Error> {
    let row = sqlx::query!(
        "SELECT status FROM follow_requests WHERE requester_id = ? AND target_id = ?",
        requester_id,
        target_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| FollowRequestRow { status: row.status }))
}

/// Opens (or re-opens) a pending follow request.
///
/// Idempotent via the `(requester_id, target_id)` primary key: a pending row
/// stays pending (timestamp kept); a declined row is re-opened (the requester
/// may ask again). The upsert also makes concurrent duplicate requests
/// harmless — the second call cannot violate the unique constraint.
#[instrument(skip(pool))]
pub async fn open_follow_request(
    pool: &SqlitePool,
    requester_id: &str,
    target_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO follow_requests (requester_id, target_id, status, created_at, updated_at)
        VALUES (?, ?, 'pending', CAST(strftime('%s','now') AS INTEGER), CAST(strftime('%s','now') AS INTEGER))
        ON CONFLICT(requester_id, target_id) DO UPDATE SET
            status = 'pending',
            updated_at = excluded.updated_at
        "#,
        requester_id,
        target_id
    )
    .execute(pool)
    .await?;

    debug!(requester_id = %requester_id, target_id = %target_id, "Social repository: follow request opened");
    Ok(())
}

/// Removes the follow request row of a directed pair (cancel/unfollow).
///
/// Deletes pending **and** historical (accepted/declined) rows: after an
/// explicit unfollow a re-follow must start from scratch (fresh request for
/// private accounts), Instagram-style.
#[instrument(skip(pool))]
pub async fn cancel_follow_request(
    pool: &SqlitePool,
    requester_id: &str,
    target_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        "DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?",
        requester_id,
        target_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Sets the status of an existing follow request row (accept/decline).
#[instrument(skip(pool))]
pub async fn set_follow_request_status(
    pool: &SqlitePool,
    requester_id: &str,
    target_id: &str,
    status: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        UPDATE follow_requests
        SET status = ?, updated_at = CAST(strftime('%s','now') AS INTEGER)
        WHERE requester_id = ? AND target_id = ?
        "#,
        status,
        requester_id,
        target_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Accepts a pending follow request: materialises the `follows` edge and marks
/// the request `accepted` — both writes in one transaction so an accepted
/// request can never exist without its follow edge (and vice versa a crash
/// cannot create an edge without an accepted request).
#[instrument(skip(pool))]
pub async fn accept_follow_request(
    pool: &SqlitePool,
    requester_id: &str,
    target_id: &str,
) -> Result<(), sqlx::Error> {
    let mut tx = crate::core::db::begin_write(pool).await?;

    sqlx::query!(
        r#"
        INSERT OR IGNORE INTO follows (follower_id, following_id, created_at)
        VALUES (?, ?, CAST(strftime('%s','now') AS INTEGER))
        "#,
        requester_id,
        target_id
    )
    .execute(&mut *tx)
    .await?;

    sqlx::query!(
        r#"
        UPDATE follow_requests
        SET status = 'accepted', updated_at = CAST(strftime('%s','now') AS INTEGER)
        WHERE requester_id = ? AND target_id = ?
        "#,
        requester_id,
        target_id
    )
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(())
}

/// Lists incoming pending follow requests for `target_id` (newest first).
///
/// Banned and soft-deleted requesters are filtered out — their requests can no
/// longer be accepted meaningfully.
#[instrument(skip(pool))]
pub async fn list_incoming_follow_requests(
    pool: &SqlitePool,
    target_id: &str,
) -> Result<Vec<FollowRequestItem>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"
        SELECT
            u.id,
            u.username,
            u.name AS display_name,
            u.picture_url AS avatar_url,
            EXISTS(
                SELECT 1 FROM follows me
                WHERE me.follower_id = ? AND me.following_id = u.id
            ) AS "is_following!: bool",
            fr.created_at
        FROM follow_requests fr
        JOIN users u ON u.id = fr.requester_id
        WHERE fr.target_id = ?
          AND fr.status = 'pending'
          AND u.is_banned = 0
          AND u.deleted_at IS NULL
        ORDER BY fr.created_at DESC, u.id ASC
        "#,
        target_id,
        target_id
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| FollowRequestItem {
            user: VideoAuthor {
                id: row.id,
                username: row.username,
                display_name: row.display_name,
                avatar_url: row.avatar_url,
                is_following: Some(row.is_following),
            },
            created_at: chrono::DateTime::from_timestamp(row.created_at, 0)
                .map(|dt| dt.to_rfc3339())
                .unwrap_or_else(|| row.created_at.to_string()),
        })
        .collect())
}

/// Lists a page of followers of `user_id` (users that follow them).
///
/// Ordered by `(follows.created_at, users.id)` DESC — newest first. The caller
/// passes `limit + 1` rows to detect whether a next page exists.
#[instrument(skip(pool))]
pub async fn list_followers(
    pool: &SqlitePool,
    viewer_id: &str,
    user_id: &str,
    cursor: Option<(i64, &str)>,
    limit: i64,
) -> Result<Vec<FollowListEntry>, sqlx::Error> {
    let (cursor_ts, cursor_id) = match cursor {
        Some((ts, id)) => (Some(ts), Some(id)),
        None => (None, None),
    };

    sqlx::query_as!(
        FollowListEntry,
        r#"
        SELECT
            u.id,
            u.username,
            u.name AS display_name,
            u.picture_url AS avatar_url,
            EXISTS(
                SELECT 1 FROM follows me
                WHERE me.follower_id = ? AND me.following_id = u.id
            ) AS "is_following!: bool",
            f.created_at
        FROM follows f
        JOIN users u ON u.id = f.follower_id
        WHERE f.following_id = ?
          AND u.is_banned = 0
          AND (? IS NULL OR f.created_at < ? OR (f.created_at = ? AND u.id < ?))
        ORDER BY f.created_at DESC, u.id DESC
        LIMIT ?
        "#,
        viewer_id,
        user_id,
        cursor_ts,
        cursor_ts,
        cursor_ts,
        cursor_id,
        limit
    )
    .fetch_all(pool)
    .await
}

/// Lists a page of users that `user_id` follows. See [`list_followers`] for
/// the pagination contract.
#[instrument(skip(pool))]
pub async fn list_following(
    pool: &SqlitePool,
    viewer_id: &str,
    user_id: &str,
    cursor: Option<(i64, &str)>,
    limit: i64,
) -> Result<Vec<FollowListEntry>, sqlx::Error> {
    let (cursor_ts, cursor_id) = match cursor {
        Some((ts, id)) => (Some(ts), Some(id)),
        None => (None, None),
    };

    sqlx::query_as!(
        FollowListEntry,
        r#"
        SELECT
            u.id,
            u.username,
            u.name AS display_name,
            u.picture_url AS avatar_url,
            EXISTS(
                SELECT 1 FROM follows me
                WHERE me.follower_id = ? AND me.following_id = u.id
            ) AS "is_following!: bool",
            f.created_at
        FROM follows f
        JOIN users u ON u.id = f.following_id
        WHERE f.follower_id = ?
          AND u.is_banned = 0
          AND (? IS NULL OR f.created_at < ? OR (f.created_at = ? AND u.id < ?))
        ORDER BY f.created_at DESC, u.id DESC
        LIMIT ?
        "#,
        viewer_id,
        user_id,
        cursor_ts,
        cursor_ts,
        cursor_ts,
        cursor_id,
        limit
    )
    .fetch_all(pool)
    .await
}

/// Searches non-banned users by username or display name.
///
/// `pattern` is a pre-escaped LIKE pattern (`%…%`), `exact` the raw query used
/// to rank exact username hits first. Deterministic order for stable typeahead
/// results.
#[instrument(skip(pool, pattern, exact))]
pub async fn search_users(
    pool: &SqlitePool,
    pattern: &str,
    exact: &str,
    limit: i64,
) -> Result<Vec<UserSearchItem>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"
        SELECT u.id, u.username, u.name AS display_name, u.picture_url AS avatar_url
        FROM users u
        WHERE u.is_banned = 0
          AND (u.username LIKE ? ESCAPE '\' OR u.name LIKE ? ESCAPE '\')
        ORDER BY (LOWER(COALESCE(u.username, '')) = LOWER(?)) DESC,
                 COALESCE(u.username, u.name) COLLATE NOCASE ASC
        LIMIT ?
        "#,
        pattern,
        pattern,
        exact,
        limit
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| UserSearchItem {
            id: row.id,
            username: row.username,
            display_name: row.display_name,
            avatar_url: row.avatar_url,
        })
        .collect())
}

/// Lists accepted friends of `viewer_id` (newest friendship first).
#[instrument(skip(pool))]
pub async fn list_friends(
    pool: &SqlitePool,
    viewer_id: &str,
) -> Result<Vec<VideoAuthor>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"
        SELECT
            u.id,
            u.username,
            u.name AS display_name,
            u.picture_url AS avatar_url,
            EXISTS(
                SELECT 1 FROM follows me
                WHERE me.follower_id = ? AND me.following_id = u.id
            ) AS "is_following!: bool"
        FROM friendships fr
        JOIN users u
          ON u.id = CASE WHEN fr.user_low = ? THEN fr.user_high ELSE fr.user_low END
        WHERE (fr.user_low = ? OR fr.user_high = ?)
          AND fr.status = 'accepted'
          AND u.is_banned = 0
        ORDER BY fr.updated_at DESC, u.id ASC
        "#,
        viewer_id,
        viewer_id,
        viewer_id,
        viewer_id
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| VideoAuthor {
            id: row.id,
            username: row.username,
            display_name: row.display_name,
            avatar_url: row.avatar_url,
            is_following: Some(row.is_following),
        })
        .collect())
}

/// Lists incoming pending friend requests for `viewer_id` (newest first).
#[instrument(skip(pool))]
pub async fn list_incoming_requests(
    pool: &SqlitePool,
    viewer_id: &str,
) -> Result<Vec<FriendRequestItem>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"
        SELECT
            u.id,
            u.username,
            u.name AS display_name,
            u.picture_url AS avatar_url,
            EXISTS(
                SELECT 1 FROM follows me
                WHERE me.follower_id = ? AND me.following_id = u.id
            ) AS "is_following!: bool",
            fr.created_at
        FROM friendships fr
        JOIN users u ON u.id = fr.requested_by
        WHERE (fr.user_low = ? OR fr.user_high = ?)
          AND fr.status = 'pending'
          AND fr.requested_by <> ?
          AND u.is_banned = 0
        ORDER BY fr.created_at DESC
        "#,
        viewer_id,
        viewer_id,
        viewer_id,
        viewer_id
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| FriendRequestItem {
            user: VideoAuthor {
                id: row.id,
                username: row.username,
                display_name: row.display_name,
                avatar_url: row.avatar_url,
                is_following: Some(row.is_following),
            },
            created_at: chrono::DateTime::from_timestamp(row.created_at, 0)
                .map(|dt| dt.to_rfc3339())
                .unwrap_or_else(|| row.created_at.to_string()),
        })
        .collect())
}

/// Loads the friendship row for a canonical pair, if any.
#[instrument(skip(pool))]
pub async fn find_friendship(
    pool: &SqlitePool,
    user_low: &str,
    user_high: &str,
) -> Result<Option<FriendshipRow>, sqlx::Error> {
    let row = sqlx::query!(
        "SELECT status, requested_by FROM friendships WHERE user_low = ? AND user_high = ?",
        user_low,
        user_high
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| FriendshipRow {
        status: row.status,
        requested_by: row.requested_by,
    }))
}

/// Inserts a pending friend request, or re-opens a declined one (the requester
/// may try again; `created_at` keeps the first-request timestamp).
#[instrument(skip(pool))]
pub async fn open_friend_request(
    pool: &SqlitePool,
    user_low: &str,
    user_high: &str,
    requested_by: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO friendships (user_low, user_high, status, requested_by, created_at, updated_at)
        VALUES (?, ?, 'pending', ?, CAST(strftime('%s','now') AS INTEGER), CAST(strftime('%s','now') AS INTEGER))
        ON CONFLICT(user_low, user_high) DO UPDATE SET
          status = 'pending',
          requested_by = excluded.requested_by,
          updated_at = excluded.updated_at
        "#,
        user_low,
        user_high,
        requested_by
    )
    .execute(pool)
    .await?;

    debug!(user_low = %user_low, user_high = %user_high, requested_by = %requested_by, "Social repository: friend request opened");
    Ok(())
}

/// Sets the status of an existing friendship row (accept/decline transitions).
#[instrument(skip(pool))]
pub async fn set_friendship_status(
    pool: &SqlitePool,
    user_low: &str,
    user_high: &str,
    status: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        UPDATE friendships
        SET status = ?, updated_at = CAST(strftime('%s','now') AS INTEGER)
        WHERE user_low = ? AND user_high = ?
        "#,
        status,
        user_low,
        user_high
    )
    .execute(pool)
    .await?;
    Ok(())
}

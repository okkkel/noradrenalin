use sqlx::{SqliteConnection, SqlitePool};
use uuid::Uuid;

use crate::core::db::begin_write;
use crate::features::content::repository::split_tags;
use crate::features::content::types::{FeedVideo, VideoAuthor};
use crate::features::interactions::types::{Reaction, SaveState, StatsRow};

/// Counter columns on `video_stats` addressed by [`bump_counter`].
#[derive(Debug, Clone, Copy)]
enum Counter {
    Like,
    Dislike,
    Share,
    Save,
}

/// Returns whether the given video row exists.
async fn video_exists(conn: &mut SqliteConnection, video_id: &str) -> Result<bool, sqlx::Error> {
    let exists = sqlx::query!(
        r#"SELECT EXISTS(SELECT 1 FROM videos WHERE id = ?) as "exists!: bool""#,
        video_id
    )
    .fetch_one(&mut *conn)
    .await?
    .exists;

    Ok(exists)
}

/// Atomically adjusts one counter column on `video_stats`.
///
/// Uses an upsert so videos without a stats row (e.g. rows created after the
/// wave-0 backfill) are handled transparently, and clamps at `0` so a
/// decrement can never produce a negative count. `video_stats` is the single
/// source of truth for interaction counters (see `CONTRACTS.md`).
async fn bump_counter(
    conn: &mut SqliteConnection,
    video_id: &str,
    counter: Counter,
    delta: i64,
    now: i64,
) -> Result<(), sqlx::Error> {
    match counter {
        Counter::Like => {
            sqlx::query!(
                r#"
                INSERT INTO video_stats (video_id, like_count, updated_at) VALUES (?, MAX(?, 0), ?)
                ON CONFLICT(video_id) DO UPDATE SET
                    like_count = MAX(like_count + ?, 0),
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
        }
        Counter::Dislike => {
            sqlx::query!(
                r#"
                INSERT INTO video_stats (video_id, dislike_count, updated_at) VALUES (?, MAX(?, 0), ?)
                ON CONFLICT(video_id) DO UPDATE SET
                    dislike_count = MAX(dislike_count + ?, 0),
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
        }
        Counter::Share => {
            sqlx::query!(
                r#"
                INSERT INTO video_stats (video_id, share_count, updated_at) VALUES (?, MAX(?, 0), ?)
                ON CONFLICT(video_id) DO UPDATE SET
                    share_count = MAX(share_count + ?, 0),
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
        }
        Counter::Save => {
            sqlx::query!(
                r#"
                INSERT INTO video_stats (video_id, save_count, updated_at) VALUES (?, MAX(?, 0), ?)
                ON CONFLICT(video_id) DO UPDATE SET
                    save_count = MAX(save_count + ?, 0),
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
        }
    }

    Ok(())
}

/// Reads the full interaction snapshot for one video and viewer.
///
/// Returns `None` when the video itself does not exist. All counters come from
/// `video_stats` and default to `0` when the row is missing; the viewer flags
/// are derived from the `likes` / `dislikes` / `saved_videos` tables (one
/// snapshot only, so they cannot disagree with the counters inside a
/// transaction).
async fn read_stats(
    conn: &mut SqliteConnection,
    video_id: &str,
    user_id: &str,
) -> Result<Option<StatsRow>, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT
            COALESCE(vs.view_count, 0) as view_count,
            COALESCE(vs.like_count, 0) as like_count,
            COALESCE(vs.dislike_count, 0) as dislike_count,
            COALESCE(vs.share_count, 0) as share_count,
            COALESCE(vs.comment_count, 0) as comment_count,
            COALESCE(vs.save_count, 0) as save_count,
            EXISTS(SELECT 1 FROM likes l WHERE l.video_id = v.id AND l.user_id = ?) as "liked!: bool",
            EXISTS(SELECT 1 FROM dislikes d WHERE d.video_id = v.id AND d.user_id = ?) as "disliked!: bool",
            EXISTS(SELECT 1 FROM saved_videos s WHERE s.video_id = v.id AND s.user_id = ?) as "saved!: bool"
        FROM videos v
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE v.id = ?
        "#,
        user_id,
        user_id,
        user_id,
        video_id
    )
    .fetch_optional(&mut *conn)
    .await?;

    Ok(row.map(|row| StatsRow {
        view_count: row.view_count,
        like_count: row.like_count,
        dislike_count: row.dislike_count,
        share_count: row.share_count,
        comment_count: row.comment_count,
        save_count: row.save_count,
        liked: row.liked,
        disliked: row.disliked,
        saved: row.saved,
    }))
}

/// Public read-only access to the stats snapshot (used by handlers/tests).
pub async fn get_stats(
    pool: &SqlitePool,
    video_id: &str,
    user_id: &str,
) -> Result<Option<StatsRow>, sqlx::Error> {
    let mut conn = pool.acquire().await?;
    read_stats(&mut conn, video_id, user_id).await
}

/// Applies an idempotent like/dislike toggle for one user and video.
///
/// Rules (frozen contract):
/// * Like and dislike are mutually exclusive: activating one removes the other.
/// * Repeating the same activation/deactivation is a no-op (INSERT OR IGNORE /
///   delete-by-key, counters move only when the membership actually changed).
/// * All counter movement happens in the same transaction as the membership
///   change, so `video_stats` and the tables can never drift apart.
///
/// Returns `None` when the video does not exist.
pub async fn set_reaction(
    pool: &SqlitePool,
    video_id: &str,
    user_id: &str,
    reaction: Reaction,
    active: bool,
) -> Result<Option<StatsRow>, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();
    let mut tx = begin_write(pool).await?;

    if !video_exists(&mut tx, video_id).await? {
        return Ok(None);
    }

    match (reaction, active) {
        (Reaction::Like, true) => {
            let inserted = sqlx::query!(
                "INSERT OR IGNORE INTO likes (video_id, user_id, created_at) VALUES (?, ?, ?)",
                video_id,
                user_id,
                now
            )
            .execute(&mut *tx)
            .await?
            .rows_affected();

            if inserted > 0 {
                let removed = sqlx::query!(
                    "DELETE FROM dislikes WHERE video_id = ? AND user_id = ?",
                    video_id,
                    user_id
                )
                .execute(&mut *tx)
                .await?
                .rows_affected();

                if removed > 0 {
                    bump_counter(&mut tx, video_id, Counter::Dislike, -1, now).await?;
                }
                bump_counter(&mut tx, video_id, Counter::Like, 1, now).await?;
            }
        }
        (Reaction::Like, false) => {
            let removed = sqlx::query!(
                "DELETE FROM likes WHERE video_id = ? AND user_id = ?",
                video_id,
                user_id
            )
            .execute(&mut *tx)
            .await?
            .rows_affected();

            if removed > 0 {
                bump_counter(&mut tx, video_id, Counter::Like, -1, now).await?;
            }
        }
        (Reaction::Dislike, true) => {
            let inserted = sqlx::query!(
                "INSERT OR IGNORE INTO dislikes (video_id, user_id, created_at) VALUES (?, ?, ?)",
                video_id,
                user_id,
                now
            )
            .execute(&mut *tx)
            .await?
            .rows_affected();

            if inserted > 0 {
                let removed = sqlx::query!(
                    "DELETE FROM likes WHERE video_id = ? AND user_id = ?",
                    video_id,
                    user_id
                )
                .execute(&mut *tx)
                .await?
                .rows_affected();

                if removed > 0 {
                    bump_counter(&mut tx, video_id, Counter::Like, -1, now).await?;
                }
                bump_counter(&mut tx, video_id, Counter::Dislike, 1, now).await?;
            }
        }
        (Reaction::Dislike, false) => {
            let removed = sqlx::query!(
                "DELETE FROM dislikes WHERE video_id = ? AND user_id = ?",
                video_id,
                user_id
            )
            .execute(&mut *tx)
            .await?
            .rows_affected();

            if removed > 0 {
                bump_counter(&mut tx, video_id, Counter::Dislike, -1, now).await?;
            }
        }
    }

    let stats = read_stats(&mut tx, video_id, user_id).await?;
    tx.commit().await?;

    Ok(stats)
}

/// Applies an idempotent save/un-save for one user and video.
///
/// Saves are a bookmark table (`saved_videos`, wave-2 migration) whose
/// `video_stats.save_count` counter is maintained like like/share: the counter
/// moves **only** when the membership actually changed, so repeating a save or
/// an un-save is a no-op for both the table and the counter. Returns the
/// resulting state (viewer flag + authoritative counter, read in the same
/// transaction), or `None` when the video does not exist (→ 404).
pub async fn set_saved(
    pool: &SqlitePool,
    video_id: &str,
    user_id: &str,
    saved: bool,
) -> Result<Option<SaveState>, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();
    let mut tx = begin_write(pool).await?;

    if !video_exists(&mut tx, video_id).await? {
        return Ok(None);
    }

    let changed = if saved {
        sqlx::query!(
            "INSERT OR IGNORE INTO saved_videos (user_id, video_id, created_at) VALUES (?, ?, ?)",
            user_id,
            video_id,
            now
        )
        .execute(&mut *tx)
        .await?
        .rows_affected()
    } else {
        sqlx::query!(
            "DELETE FROM saved_videos WHERE user_id = ? AND video_id = ?",
            user_id,
            video_id
        )
        .execute(&mut *tx)
        .await?
        .rows_affected()
    };

    if changed > 0 {
        let delta = if saved { 1 } else { -1 };
        bump_counter(&mut tx, video_id, Counter::Save, delta, now).await?;
    }

    // Left join so a no-op on a video without a stats row still answers `0`
    // instead of failing the read.
    let save_count = sqlx::query_scalar!(
        r#"
        SELECT COALESCE(vs.save_count, 0)
        FROM videos v
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE v.id = ?
        "#,
        video_id
    )
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok(Some(SaveState { saved, save_count }))
}

/// Records one share event and increments `share_count` in the same transaction.
///
/// Returns the new share count, or `None` when the video does not exist.
pub async fn insert_share(
    pool: &SqlitePool,
    video_id: &str,
    user_id: &str,
) -> Result<Option<i64>, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();
    let mut tx = begin_write(pool).await?;

    if !video_exists(&mut tx, video_id).await? {
        return Ok(None);
    }

    sqlx::query!(
        "INSERT INTO shares (id, video_id, user_id, created_at) VALUES (?, ?, ?, ?)",
        Uuid::new_v4().to_string(),
        video_id,
        user_id,
        now
    )
    .execute(&mut *tx)
    .await?;

    bump_counter(&mut tx, video_id, Counter::Share, 1, now).await?;

    let share_count = sqlx::query_scalar!(
        "SELECT share_count FROM video_stats WHERE video_id = ?",
        video_id
    )
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok(Some(share_count))
}

/// Increments `view_count` and returns the new value.
///
/// De-duplication happens before this call (see `view_dedup`); this function
/// always counts the view it is given. Returns `None` when the video does not
/// exist.
///
/// The existence check and the counter increment are one atomic statement on
/// purpose. A deferred `BEGIN` + `SELECT` + `INSERT/UPDATE` would upgrade a
/// read snapshot to a write transaction; if another connection commits in
/// between, SQLite fails immediately with `SQLITE_BUSY_SNAPSHOT` (code 5) and
/// the busy timeout does not apply. A single upsert has no read snapshot to
/// invalidate, so parallel `POST /view` calls from the feed only queue on the
/// WAL write lock (covered by `busy_timeout`).
pub async fn record_view(pool: &SqlitePool, video_id: &str) -> Result<Option<i64>, sqlx::Error> {
    let now = chrono::Utc::now().timestamp();

    let view_count = sqlx::query_scalar!(
        r#"
        INSERT INTO video_stats (video_id, view_count, updated_at)
        SELECT ?, 1, ?
        WHERE EXISTS (SELECT 1 FROM videos WHERE id = ?)
        ON CONFLICT(video_id) DO UPDATE SET
            view_count = view_count + 1,
            updated_at = excluded.updated_at
        RETURNING view_count
        "#,
        video_id,
        now,
        video_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(view_count)
}

/// Reads the current `view_count` without incrementing (de-duplicated views).
///
/// Returns `None` when the video does not exist.
pub async fn read_view_count(
    pool: &SqlitePool,
    video_id: &str,
) -> Result<Option<i64>, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT COALESCE(vs.view_count, 0) as view_count
        FROM videos v
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE v.id = ?
        "#,
        video_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| row.view_count))
}

/// Whether `user_id` identifies an active viewer (not banned, not soft-deleted).
///
/// Only used by the public deep-link handler to decide whether a presented
/// bearer token may act as a content viewer for private-account gating; every
/// negative outcome (unknown, banned, deleted) is treated as anonymous.
pub async fn is_active_viewer(pool: &SqlitePool, user_id: &str) -> Result<bool, sqlx::Error> {
    let active = sqlx::query_scalar!(
        r#"SELECT EXISTS(
            SELECT 1 FROM users
            WHERE id = ? AND deleted_at IS NULL AND is_banned = 0
        ) as "exists!: bool""#,
        user_id
    )
    .fetch_one(pool)
    .await?;

    Ok(active)
}

/// Loads the public video detail DTO for one video.
///
/// Reuses the feed DTO (`FeedVideo`) so the detail page and the feed share one
/// wire shape. Counters come from `video_stats`, tags from `video_tags`.
/// `share_url` is set to a relative placeholder here; the service replaces it
/// with an absolute URL when `public_app_url` is configured.
///
/// The deep-link route is intentionally not filtered by `status`/`visibility`
/// (frozen contract, see `CONTRACTS.md`): the frontend detail page decides how
/// to present pending/private content, and video ids are unguessable UUIDs.
///
/// Top-5 private accounts: the query resolves to `None` (404) when the creator
/// has `private_account = 1` and the viewer is neither the creator nor an
/// approved follower — this endpoint must not leak the stream URL. An
/// anonymous viewer (`viewer_id = None`) never unlocks a private video.
pub async fn get_video_detail(
    pool: &SqlitePool,
    video_id: &str,
    viewer_id: Option<&str>,
) -> Result<Option<FeedVideo>, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT
            v.id as video_id,
            v.title,
            v.description,
            v.duration_seconds,
            v.hls_playlist_url,
            v.thumbnail_url,
            v.status,
            COALESCE(vs.view_count, 0) as views_count,
            COALESCE(vs.like_count, 0) as likes_count,
            COALESCE(vs.comment_count, 0) as comment_count,
            COALESCE(vs.share_count, 0) as share_count,
            COALESCE(vs.save_count, 0) as save_count,
            COALESCE((
                SELECT GROUP_CONCAT(vt.tag, char(31))
                FROM video_tags vt
                WHERE vt.video_id = v.id
            ), '') as tags,
            v.created_at,
            u.id as author_id,
            u.name as author_name,
            u.username as author_username,
            u.picture_url as author_picture_url
        FROM videos v
        JOIN users u ON u.id = v.creator_id
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE v.id = ?
          AND (
            COALESCE((
                SELECT us.private_account FROM user_settings us WHERE us.user_id = u.id
            ), 0) = 0
            OR u.id = ?
            OR EXISTS(
                SELECT 1 FROM follows f
                WHERE f.follower_id = ? AND f.following_id = u.id
            )
          )
        "#,
        video_id,
        viewer_id,
        viewer_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| FeedVideo {
        id: row.video_id.clone(),
        title: row.title,
        description: row.description,
        tags: split_tags(&row.tags),
        duration_seconds: row.duration_seconds,
        thumbnail_url: row.thumbnail_url,
        stream_url: row.hls_playlist_url.unwrap_or_default(),
        share_url: format!("/video/{}", row.video_id),
        author: VideoAuthor {
            id: row.author_id,
            username: row.author_username,
            display_name: row.author_name,
            avatar_url: row.author_picture_url,
            is_following: None,
        },
        created_at: chrono::DateTime::from_timestamp(row.created_at, 0)
            .map(|dt| dt.to_rfc3339())
            .unwrap_or_else(|| row.created_at.to_string()),
        status: row.status,
        views_count: row.views_count,
        likes_count: row.likes_count,
        comment_count: row.comment_count,
        share_count: row.share_count,
        saves_count: row.save_count,
    }))
}

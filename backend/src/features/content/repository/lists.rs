use sqlx::SqlitePool;
use tracing::instrument;

use crate::features::content::types::{FeedVideo, VideoAuthor};

use super::common::{build_share_url, format_created_at, split_tags};

/// A saved/liked list entry: the feed DTO plus the interaction timestamp the
/// keyset cursor is built from (`saved_videos.created_at` / `likes.created_at`).
/// Ordering is "most recently saved/liked first", independent of the video's
/// own `created_at` inside the DTO.
#[derive(Debug)]
pub struct ListedVideo {
    pub created_at: i64,
    pub video: FeedVideo,
}

/// Raw row shared by the saved/liked list queries.
#[derive(Debug)]
struct ListedRow {
    id: String,
    title: String,
    description: Option<String>,
    duration_seconds: i64,
    hls_playlist_url: Option<String>,
    thumbnail_url: Option<String>,
    status: String,
    created_at: i64,
    author_id: String,
    author_name: String,
    author_username: Option<String>,
    author_picture_url: Option<String>,
    view_count: i64,
    like_count: i64,
    comment_count: i64,
    share_count: i64,
    save_count: i64,
    tags: String,
    list_created_at: i64,
}

impl ListedRow {
    fn into_listed_video(self, share_base: &str) -> ListedVideo {
        let list_created_at = self.list_created_at;
        ListedVideo {
            created_at: list_created_at,
            video: FeedVideo {
                id: self.id.clone(),
                title: self.title,
                description: self.description,
                tags: split_tags(&self.tags),
                duration_seconds: self.duration_seconds,
                thumbnail_url: self.thumbnail_url,
                stream_url: self.hls_playlist_url.unwrap_or_default(),
                share_url: build_share_url(share_base, &self.id),
                author: VideoAuthor {
                    id: self.author_id,
                    username: self.author_username,
                    display_name: self.author_name,
                    avatar_url: self.author_picture_url,
                    is_following: None,
                },
                created_at: format_created_at(self.created_at),
                status: self.status,
                views_count: self.view_count,
                likes_count: self.like_count,
                comment_count: self.comment_count,
                share_count: self.share_count,
                saves_count: self.save_count,
            },
        }
    }
}

/// Fetches one page of the user's saved videos (wave 2, agent C2).
///
/// Keyset pagination on `(saved_videos.created_at, video_id)` DESC (the feed's
/// `(created_at, id)` pattern, aged by the *save* timestamp). Video visibility
/// rules mirror the feed: ready + public, active (unbanned, not deleted)
/// creators, private-account videos only when the list owner is the creator or
/// an approved follower; counters come from `video_stats`, tags from
/// `video_tags`.
#[instrument(skip(pool, cursor))]
pub async fn list_saved_videos(
    pool: &SqlitePool,
    user_id: &str,
    cursor: Option<(i64, String)>,
    share_base: &str,
    limit: i64,
) -> Result<Vec<ListedVideo>, sqlx::Error> {
    let (cursor_ts, cursor_id) = match cursor {
        Some((ts, id)) => (Some(ts), Some(id)),
        None => (None, None),
    };

    let rows = sqlx::query_as!(
        ListedRow,
        r#"
        SELECT
            v.id AS id,
            v.title AS title,
            v.description AS description,
            v.duration_seconds AS duration_seconds,
            v.hls_playlist_url AS hls_playlist_url,
            v.thumbnail_url AS thumbnail_url,
            v.status AS status,
            v.created_at AS created_at,
            u.id AS author_id,
            u.name AS author_name,
            u.username AS author_username,
            u.picture_url AS author_picture_url,
            COALESCE(vs.view_count, 0) AS view_count,
            COALESCE(vs.like_count, 0) AS like_count,
            COALESCE(vs.comment_count, 0) AS comment_count,
            COALESCE(vs.share_count, 0) AS share_count,
            COALESCE(vs.save_count, 0) AS save_count,
            COALESCE((
                SELECT GROUP_CONCAT(vt.tag, char(31))
                FROM video_tags vt
                WHERE vt.video_id = v.id
            ), '') AS tags,
            sv.created_at AS list_created_at
        FROM saved_videos sv
        JOIN videos v ON v.id = sv.video_id
        JOIN users u ON u.id = v.creator_id
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE sv.user_id = ?
          AND v.status = 'ready'
          AND v.visibility = 'public'
          AND u.is_banned = 0
          AND u.deleted_at IS NULL
          AND (
            COALESCE((
                SELECT us.private_account FROM user_settings us
                WHERE us.user_id = u.id
            ), 0) = 0
            OR u.id = ?
            OR EXISTS (
                SELECT 1 FROM follows pf
                WHERE pf.follower_id = ? AND pf.following_id = u.id
            )
          )
          AND (? IS NULL OR sv.created_at < ? OR (sv.created_at = ? AND v.id < ?))
        ORDER BY sv.created_at DESC, v.id DESC
        LIMIT ?
        "#,
        user_id,
        user_id,
        user_id,
        cursor_ts,
        cursor_ts,
        cursor_ts,
        cursor_id,
        limit
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| row.into_listed_video(share_base))
        .collect())
}

/// Fetches one page of the user's liked videos (wave 2, agent C2).
///
/// Same shape/filters as [`list_saved_videos`], ordered by the like timestamp.
#[instrument(skip(pool, cursor))]
pub async fn list_liked_videos(
    pool: &SqlitePool,
    user_id: &str,
    cursor: Option<(i64, String)>,
    share_base: &str,
    limit: i64,
) -> Result<Vec<ListedVideo>, sqlx::Error> {
    let (cursor_ts, cursor_id) = match cursor {
        Some((ts, id)) => (Some(ts), Some(id)),
        None => (None, None),
    };

    let rows = sqlx::query_as!(
        ListedRow,
        r#"
        SELECT
            v.id AS id,
            v.title AS title,
            v.description AS description,
            v.duration_seconds AS duration_seconds,
            v.hls_playlist_url AS hls_playlist_url,
            v.thumbnail_url AS thumbnail_url,
            v.status AS status,
            v.created_at AS created_at,
            u.id AS author_id,
            u.name AS author_name,
            u.username AS author_username,
            u.picture_url AS author_picture_url,
            COALESCE(vs.view_count, 0) AS view_count,
            COALESCE(vs.like_count, 0) AS like_count,
            COALESCE(vs.comment_count, 0) AS comment_count,
            COALESCE(vs.share_count, 0) AS share_count,
            COALESCE(vs.save_count, 0) AS save_count,
            COALESCE((
                SELECT GROUP_CONCAT(vt.tag, char(31))
                FROM video_tags vt
                WHERE vt.video_id = v.id
            ), '') AS tags,
            l.created_at AS list_created_at
        FROM likes l
        JOIN videos v ON v.id = l.video_id
        JOIN users u ON u.id = v.creator_id
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE l.user_id = ?
          AND v.status = 'ready'
          AND v.visibility = 'public'
          AND u.is_banned = 0
          AND u.deleted_at IS NULL
          AND (
            COALESCE((
                SELECT us.private_account FROM user_settings us
                WHERE us.user_id = u.id
            ), 0) = 0
            OR u.id = ?
            OR EXISTS (
                SELECT 1 FROM follows pf
                WHERE pf.follower_id = ? AND pf.following_id = u.id
            )
          )
          AND (? IS NULL OR l.created_at < ? OR (l.created_at = ? AND v.id < ?))
        ORDER BY l.created_at DESC, v.id DESC
        LIMIT ?
        "#,
        user_id,
        user_id,
        user_id,
        cursor_ts,
        cursor_ts,
        cursor_ts,
        cursor_id,
        limit
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| row.into_listed_video(share_base))
        .collect())
}

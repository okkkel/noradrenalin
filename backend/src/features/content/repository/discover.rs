use sqlx::SqlitePool;
use tracing::instrument;

use crate::features::content::types::{FeedVideo, VideoAuthor};

use super::common::{build_share_url, format_created_at, split_tags};

/// Raw row of the discover search query.
#[derive(Debug)]
struct SearchRow {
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
    follow_boost: bool,
}

impl SearchRow {
    fn into_feed_video(self, share_base: &str) -> FeedVideo {
        let stream_url = self.hls_playlist_url.unwrap_or_default();
        let is_following = Some(self.follow_boost);
        FeedVideo {
            id: self.id.clone(),
            title: self.title,
            description: self.description,
            tags: split_tags(&self.tags),
            duration_seconds: self.duration_seconds,
            thumbnail_url: self.thumbnail_url,
            stream_url,
            share_url: build_share_url(share_base, &self.id),
            author: VideoAuthor {
                id: self.author_id,
                username: self.author_username,
                display_name: self.author_name,
                avatar_url: self.author_picture_url,
                is_following,
            },
            created_at: format_created_at(self.created_at),
            status: self.status,
            views_count: self.view_count,
            likes_count: self.like_count,
            comment_count: self.comment_count,
            share_count: self.share_count,
            saves_count: self.save_count,
        }
    }
}

/// Searches ready+public videos by title, description or normalised tag.
///
/// Keyset pagination on `(created_at, id)` DESC; `pattern` must already be an
/// escaped `%…%` LIKE pattern (the service builds it).
///
/// Top-5 private accounts: hits from `private_account = 1` creators are only
/// returned to the creator itself and approved followers.
#[instrument(skip(pool, pattern))]
pub async fn search_videos(
    pool: &SqlitePool,
    viewer_id: &str,
    pattern: &str,
    cursor: Option<(i64, &str)>,
    share_base: &str,
    limit: i64,
) -> Result<Vec<FeedVideo>, sqlx::Error> {
    let (cursor_ts, cursor_id) = match cursor {
        Some((ts, id)) => (Some(ts), Some(id)),
        None => (None, None),
    };

    let rows = sqlx::query_as!(
        SearchRow,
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
            EXISTS(
                SELECT 1 FROM follows f
                WHERE f.follower_id = ? AND f.following_id = v.creator_id
            ) AS "follow_boost!: bool"
        FROM videos v
        JOIN users u ON u.id = v.creator_id
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE v.status = 'ready'
          AND v.visibility = 'public'
          AND u.is_banned = 0
          AND u.deleted_at IS NULL
          AND (
            v.title LIKE ? ESCAPE '\'
            OR COALESCE(v.description, '') LIKE ? ESCAPE '\'
            OR EXISTS (
                SELECT 1 FROM video_tags vt3
                WHERE vt3.video_id = v.id AND vt3.tag LIKE ? ESCAPE '\'
            )
          )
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
          AND (? IS NULL OR v.created_at < ? OR (v.created_at = ? AND v.id < ?))
        ORDER BY v.created_at DESC, v.id DESC
        LIMIT ?
        "#,
        viewer_id,
        pattern,
        pattern,
        pattern,
        viewer_id,
        viewer_id,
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
        .map(|row| row.into_feed_video(share_base))
        .collect())
}

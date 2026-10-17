use std::sync::OnceLock;

use sqlx::SqlitePool;
use tracing::{debug, instrument, warn};

use crate::features::content::types::{FeedVideo, TrendItem, VideoAuthor};

/// Separator used with `GROUP_CONCAT` to encode tag lists in a single column.
const TAG_SEPARATOR: char = '\u{1f}';

/// Base URL used for absolute share/deep links when `public_app_url` is unset.
pub const DEFAULT_PUBLIC_APP_URL: &str = "http://localhost:5173";

/// Weight of the recency term. Fixed in code: `core/config.rs` (frozen) only
/// exposes the interaction weights + follow boost.
pub const RECENCY_WEIGHT: f64 = 1.0;

/// Weight of the viewer-interest match term. Fixed in code (see above).
pub const INTEREST_WEIGHT: f64 = 1.0;

/// Splits a `GROUP_CONCAT`-encoded tag list back into individual tags.
pub(crate) fn split_tags(raw: &str) -> Vec<String> {
    raw.split(TAG_SEPARATOR)
        .filter(|tag| !tag.is_empty())
        .map(str::to_string)
        .collect()
}

/// Resolves the public base URL for share links: trims, strips a trailing
/// slash and falls back to [`DEFAULT_PUBLIC_APP_URL`] (warned once per process).
pub fn resolve_public_base_url(public_app_url: Option<&str>) -> String {
    match public_app_url
        .map(str::trim)
        .filter(|base| !base.is_empty())
    {
        Some(base) => base.trim_end_matches('/').to_string(),
        None => {
            static WARNED: OnceLock<()> = OnceLock::new();
            WARNED.get_or_init(|| {
                warn!(
                    "public_app_url is not configured – share links fall back to {DEFAULT_PUBLIC_APP_URL}"
                );
            });
            DEFAULT_PUBLIC_APP_URL.to_string()
        }
    }
}

/// Builds the absolute share/deep link for a video.
pub fn build_share_url(share_base: &str, video_id: &str) -> String {
    format!("{share_base}/video/{video_id}")
}

/// Ranking weights of the score feed, sourced from `Config` in the service.
#[derive(Debug, Clone, Copy)]
pub struct FeedWeights {
    pub like: f64,
    pub watch: f64,
    pub share: f64,
    pub follow: f64,
}

impl Default for FeedWeights {
    fn default() -> Self {
        Self {
            like: 1.0,
            watch: 1.5,
            share: 2.0,
            follow: 0.75,
        }
    }
}

/// Frozen keyset cursor of the score feed: `"<ref_ts>:<score>:<video_id>"`.
///
/// `ref_ts` is the reference time the scores were computed with. Keeping it
/// frozen across pages makes the `(score, id)` keyset stable even though fresh
/// telemetry would otherwise shift the recency component and duplicate or skip
/// the boundary row.
#[derive(Debug, Clone, PartialEq)]
pub struct ScoreCursor {
    pub ref_ts: i64,
    pub score: f64,
    pub video_id: String,
}

/// A ranked feed entry: video DTO plus the computed score for the next cursor.
#[derive(Debug)]
pub struct ScoredFeedVideo {
    pub video: FeedVideo,
    pub score: f64,
}

/// Fetches one ranked feed page.
///
/// Scoring (all SQL, no ML):
/// `recency + w_like·like_rate + w_watch·avg_completion + w_share·share_rate
///  + follow_boost + interest_match`.
///
/// - `recency` uses the frozen `ref_ts` instead of `strftime('now')` on the
///   row, so repeated pages share one time basis.
/// - `avg_completion` averages only `watch_time` telemetry events (view events
///   carry no meaningful watch time).
/// - `interest_match` sums the viewer's `user_interests` weights for the
///   video's normalised tags.
/// - `following_only` restricts to creators the viewer follows (F3-2).
/// - Top-5 private accounts: videos of `private_account = 1` creators are only
///   included for the creator itself and approved followers.
/// - Tags come from `video_tags` (never JSON1); counters from `video_stats`.
#[instrument(skip(pool, weights, cursor))]
pub async fn get_ranked_feed(
    pool: &SqlitePool,
    viewer_id: &str,
    following_only: bool,
    weights: FeedWeights,
    ref_ts: i64,
    cursor: Option<&ScoreCursor>,
    share_base: &str,
    limit: i64,
) -> Result<Vec<ScoredFeedVideo>, sqlx::Error> {
    let following_filter: Option<i64> = following_only.then_some(1);
    let (cursor_score, cursor_id) = match cursor {
        Some(cursor) => (Some(cursor.score), Some(cursor.video_id.as_str())),
        None => (None, None),
    };

    let rows = sqlx::query_as!(
        RankedRow,
        r#"
        WITH scored AS (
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
                ) AS follow_boost,
                COALESCE((
                    SELECT SUM(ui.weight)
                    FROM user_interests ui
                    JOIN video_tags vt2 ON vt2.video_id = v.id AND vt2.tag = ui.tag
                    WHERE ui.user_id = ?
                ), 0) AS interest_match,
                (1.0 / (1.0 + MAX(? - v.created_at, 0) / 3600.0)) AS recency,
                (COALESCE(vs.like_count, 0) * 1.0 / MAX(COALESCE(vs.view_count, 0), 1)) AS like_rate,
                COALESCE((
                    SELECT AVG(te.watch_time_ms) * 1.0
                    FROM telemetry_events te
                    WHERE te.video_id = v.id AND te.event_type = 'watch_time'
                ) / MAX(v.duration_seconds * 1000, 1), 0) AS avg_completion,
                (COALESCE(vs.share_count, 0) * 1.0 / MAX(COALESCE(vs.view_count, 0), 1)) AS share_rate
            FROM videos v
            JOIN users u ON u.id = v.creator_id
            LEFT JOIN video_stats vs ON vs.video_id = v.id
            WHERE v.status = 'ready'
              AND v.visibility = 'public'
              AND u.is_banned = 0
              AND u.deleted_at IS NULL
              AND (? IS NULL OR v.creator_id IN (
                  SELECT following_id FROM follows WHERE follower_id = ?
              ))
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
        ),
        ranked AS (
            SELECT
                scored.*,
                (? * recency
                 + ? * like_rate
                 + ? * avg_completion
                 + ? * share_rate
                 + ? * follow_boost
                 + ? * interest_match) AS score
            FROM scored
        )
        SELECT
            id,
            title,
            description,
            duration_seconds,
            hls_playlist_url,
            thumbnail_url,
            status,
            created_at,
            author_id,
            author_name,
            author_username,
            author_picture_url,
            view_count AS "view_count!: i64",
            like_count AS "like_count!: i64",
            comment_count AS "comment_count!: i64",
            share_count AS "share_count!: i64",
            save_count AS "save_count!: i64",
            tags AS "tags!: String",
            follow_boost AS "follow_boost!: bool",
            score AS "score!: f64"
        FROM ranked
        WHERE (? IS NULL OR score < ? OR (score = ? AND id < ?))
        ORDER BY score DESC, id DESC
        LIMIT ?
        "#,
        viewer_id,
        viewer_id,
        ref_ts,
        following_filter,
        viewer_id,
        viewer_id,
        viewer_id,
        RECENCY_WEIGHT,
        weights.like,
        weights.watch,
        weights.share,
        weights.follow,
        INTEREST_WEIGHT,
        cursor_score,
        cursor_score,
        cursor_score,
        cursor_id,
        limit
    )
    .fetch_all(pool)
    .await?;

    debug!(
        viewer_id = %viewer_id,
        following_only = %following_only,
        rows = %rows.len(),
        "Content repository: ranked feed fetched"
    );

    Ok(rows
        .into_iter()
        .map(|row| {
            let score = row.score;
            ScoredFeedVideo {
                video: row.into_feed_video(share_base),
                score,
            }
        })
        .collect())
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

/// Aggregates trending tags over videos created since `since_ts`.
///
/// Each row: tag, number of videos carrying it, summed views of those videos.
/// Ordered by views (then video count, then tag) — stable across ties.
///
/// Top-5 private accounts: trends have no viewer context, so videos from
/// `private_account = 1` creators are excluded entirely.
#[instrument(skip(pool))]
pub async fn get_trending_tags(
    pool: &SqlitePool,
    since_ts: i64,
    limit: i64,
) -> Result<Vec<TrendItem>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"
        SELECT
            vt.tag AS tag,
            COUNT(*) AS video_count,
            COALESCE(SUM(vs.view_count), 0) AS view_count
        FROM video_tags vt
        JOIN videos v ON v.id = vt.video_id
        LEFT JOIN video_stats vs ON vs.video_id = v.id
        WHERE v.status = 'ready'
          AND v.visibility = 'public'
          AND v.created_at >= ?
          AND COALESCE((
              SELECT us.private_account FROM user_settings us
              WHERE us.user_id = v.creator_id
          ), 0) = 0
        GROUP BY vt.tag
        ORDER BY view_count DESC, video_count DESC, vt.tag ASC
        LIMIT ?
        "#,
        since_ts,
        limit
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| TrendItem {
            tag: row.tag,
            video_count: row.video_count,
            view_count: row.view_count,
        })
        .collect())
}

/// Raw row of the ranked feed query.
#[derive(Debug)]
struct RankedRow {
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
    score: f64,
}

impl RankedRow {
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

/// Epoch seconds → RFC3339 (fallback: raw number as string).
fn format_created_at(created_at: i64) -> String {
    chrono::DateTime::from_timestamp(created_at, 0)
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_else(|| created_at.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn seed_user(pool: &SqlitePool, id: &str) {
        sqlx::query!(
            r#"
            INSERT INTO users (id, google_id, email, name, username)
            VALUES (?, ?, ?, ?, ?)
            "#,
            id,
            format!("google-{id}"),
            format!("{id}@example.com"),
            format!("User {id}"),
            id
        )
        .execute(pool)
        .await
        .expect("seed user");
    }

    async fn seed_video(
        pool: &SqlitePool,
        id: &str,
        creator: &str,
        created_at: i64,
        duration_seconds: i64,
    ) {
        sqlx::query!(
            r#"
            INSERT INTO videos
                (id, creator_id, title, description, hashtags, raw_file_key, status, visibility, created_at, updated_at, duration_seconds)
            VALUES (?, ?, ?, ?, '[]', ?, 'ready', 'public', ?, ?, ?)
            "#,
            id,
            creator,
            format!("Video {id}"),
            format!("Description of {id}"),
            format!("raw/{id}.mp4"),
            created_at,
            created_at,
            duration_seconds
        )
        .execute(pool)
        .await
        .expect("seed video");
    }

    async fn seed_tag(pool: &SqlitePool, video_id: &str, tag: &str) {
        sqlx::query!(
            "INSERT INTO video_tags (video_id, tag) VALUES (?, ?)",
            video_id,
            tag
        )
        .execute(pool)
        .await
        .expect("seed tag");
    }

    async fn seed_stats(
        pool: &SqlitePool,
        video_id: &str,
        views: i64,
        likes: i64,
        shares: i64,
        saves: i64,
    ) {
        sqlx::query!(
            r#"
            INSERT INTO video_stats (video_id, view_count, like_count, share_count, save_count, updated_at)
            VALUES (?, ?, ?, ?, ?, 0)
            "#,
            video_id,
            views,
            likes,
            shares,
            saves
        )
        .execute(pool)
        .await
        .expect("seed stats");
    }

    async fn seed_interest(pool: &SqlitePool, user_id: &str, tag: &str, weight: f64) {
        sqlx::query!(
            "INSERT INTO user_interests (user_id, tag, weight, updated_at) VALUES (?, ?, ?, 0)",
            user_id,
            tag,
            weight
        )
        .execute(pool)
        .await
        .expect("seed interest");
    }

    async fn seed_follow(pool: &SqlitePool, follower: &str, following: &str, created_at: i64) {
        sqlx::query!(
            "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)",
            follower,
            following,
            created_at
        )
        .execute(pool)
        .await
        .expect("seed follow");
    }

    /// Enables the private-account flag for `user_id` (`user_settings` upsert).
    async fn seed_private(pool: &SqlitePool, user_id: &str) {
        sqlx::query!(
            r#"
            INSERT INTO user_settings (user_id, private_account, updated_at)
            VALUES (?, 1, 0)
            ON CONFLICT(user_id) DO UPDATE SET private_account = 1
            "#,
            user_id
        )
        .execute(pool)
        .await
        .expect("enable private account");
    }

    /// Inserts a `saved_videos` membership row.
    async fn seed_saved(pool: &SqlitePool, user_id: &str, video_id: &str, created_at: i64) {
        sqlx::query!(
            "INSERT INTO saved_videos (user_id, video_id, created_at) VALUES (?, ?, ?)",
            user_id,
            video_id,
            created_at
        )
        .execute(pool)
        .await
        .expect("seed saved");
    }

    /// Inserts a `likes` membership row.
    async fn seed_like(pool: &SqlitePool, user_id: &str, video_id: &str, created_at: i64) {
        sqlx::query!(
            "INSERT INTO likes (video_id, user_id, created_at) VALUES (?, ?, ?)",
            video_id,
            user_id,
            created_at
        )
        .execute(pool)
        .await
        .expect("seed like");
    }

    async fn seed_watch_time(pool: &SqlitePool, user_id: &str, video_id: &str, ms: i64) {
        sqlx::query!(
            r#"
            INSERT INTO telemetry_events (id, user_id, video_id, event_type, watch_time_ms)
            VALUES (?, ?, ?, 'watch_time', ?)
            "#,
            uuid::Uuid::new_v4().to_string(),
            user_id,
            video_id,
            ms
        )
        .execute(pool)
        .await
        .expect("seed watch time");
    }

    const REF_TS: i64 = 2_000_000;

    /// Two viewers with disjoint interests must see the two videos in
    /// opposite orders — the interest_match term drives the ranking.
    #[sqlx::test]
    async fn test_interest_profiles_sort_differently(pool: SqlitePool) {
        seed_user(&pool, "alice").await;
        seed_user(&pool, "bob").await;
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v-skate", "creator", REF_TS - 100, 10).await;
        seed_tag(&pool, "v-skate", "skate").await;
        seed_video(&pool, "v-cook", "creator", REF_TS - 100, 10).await;
        seed_tag(&pool, "v-cook", "cooking").await;

        seed_interest(&pool, "alice", "skate", 1.0).await;
        seed_interest(&pool, "bob", "cooking", 1.0).await;

        let alice_feed = get_ranked_feed(
            &pool,
            "alice",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("alice feed");
        assert_eq!(
            alice_feed[0].video.id, "v-skate",
            "alice's skate interest must rank the skate video first"
        );

        let bob_feed = get_ranked_feed(
            &pool,
            "bob",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("bob feed");
        assert_eq!(
            bob_feed[0].video.id, "v-cook",
            "bob's cooking interest must rank the cooking video first"
        );
    }

    /// `following_only` keeps only videos from followed creators; the author
    /// DTO carries `isFollowing` for the plain feed.
    #[sqlx::test]
    async fn test_following_mode_filters_to_followed_creators(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "followed").await;
        seed_user(&pool, "stranger").await;
        seed_video(&pool, "v-followed", "followed", REF_TS - 100, 10).await;
        seed_video(&pool, "v-stranger", "stranger", REF_TS - 100, 10).await;
        seed_follow(&pool, "viewer", "followed", REF_TS - 500).await;

        let all = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("foryou");
        assert_eq!(all.len(), 2);

        let following = get_ranked_feed(
            &pool,
            "viewer",
            true,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("following");
        assert_eq!(following.len(), 1);
        assert_eq!(following[0].video.id, "v-followed");
        assert_eq!(following[0].video.author.is_following, Some(true));

        let stranger_video = all
            .iter()
            .find(|e| e.video.id == "v-stranger")
            .expect("stranger");
        assert_eq!(stranger_video.video.author.is_following, Some(false));
    }

    /// Follow boost orders a followed creator's video above an equal one.
    #[sqlx::test]
    async fn test_follow_boost_ranks_followed_creator_first(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "followed").await;
        seed_user(&pool, "stranger").await;
        seed_video(&pool, "v-a", "stranger", REF_TS - 100, 10).await;
        seed_video(&pool, "v-b", "followed", REF_TS - 100, 10).await;
        seed_follow(&pool, "viewer", "followed", REF_TS - 500).await;

        let feed = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("feed");

        assert_eq!(
            feed[0].video.id, "v-b",
            "followed creator's video ranks first"
        );
    }

    /// Pagination contract: five videos with identical created_at produce
    /// identical scores; paging with the (score,id) keyset must visit every
    /// video exactly once. The second page uses the frozen `ref_ts` from the
    /// cursor even though a newer video was inserted in between (drift case).
    #[sqlx::test]
    async fn test_score_pagination_no_duplicates_or_gaps_on_ties(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "creator").await;
        let mut ids = Vec::new();
        for i in 0..5 {
            let id = format!("v{i}");
            seed_video(&pool, &id, "creator", REF_TS - 100, 10).await;
            ids.push(id);
        }

        let page1 = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            2,
        )
        .await
        .expect("page1");
        assert_eq!(page1.len(), 2);
        for pair in page1.windows(2) {
            assert!(
                pair[0].score > pair[1].score
                    || (pair[0].score == pair[1].score && pair[0].video.id > pair[1].video.id),
                "page1 must be ordered by (score, id) DESC"
            );
        }

        // Drift case: a new video appears between the requests. The frozen
        // ref_ts in the cursor keeps the keyset consistent.
        seed_video(&pool, "v-new", "creator", REF_TS - 10, 10).await;

        let cursor = ScoreCursor {
            ref_ts: REF_TS,
            score: page1[1].score,
            video_id: page1[1].video.id.clone(),
        };
        let page2 = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            Some(&cursor),
            "http://test",
            2,
        )
        .await
        .expect("page2");
        let cursor = ScoreCursor {
            ref_ts: REF_TS,
            score: page2[1].score,
            video_id: page2[1].video.id.clone(),
        };
        let page3 = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            Some(&cursor),
            "http://test",
            2,
        )
        .await
        .expect("page3");

        let mut seen: Vec<String> = page1
            .iter()
            .chain(page2.iter())
            .chain(page3.iter())
            .map(|entry| entry.video.id.clone())
            .collect();
        let count = seen.len();
        seen.sort();
        seen.dedup();
        assert_eq!(count, seen.len(), "no duplicates across pages");
        assert_eq!(
            seen.len(),
            5,
            "all five original videos visited exactly once: {seen:?}"
        );
    }

    /// `avg_completion` averages only `watch_time` events (inclusive of the
    /// division by video duration) and lifts the score.
    #[sqlx::test]
    async fn test_watch_time_average_uses_watch_time_events(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v-watched", "creator", REF_TS - 100, 10).await;
        seed_video(&pool, "v-plain", "creator", REF_TS - 100, 10).await;
        // 100% completion for v-watched; a view event must not count.
        seed_watch_time(&pool, "viewer", "v-watched", 10_000).await;
        seed_watch_time(&pool, "viewer", "v-watched", 8_000).await;
        sqlx::query!(
            r#"
            INSERT INTO telemetry_events (id, user_id, video_id, event_type, watch_time_ms)
            VALUES (?, 'viewer', 'v-plain', 'view', 9000)
            "#,
            uuid::Uuid::new_v4().to_string()
        )
        .execute(&pool)
        .await
        .expect("seed view event");

        let feed = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("feed");

        assert_eq!(feed[0].video.id, "v-watched");
        // interest/stat terms are zero: score = recency + w_watch*avg_completion
        let recency = 1.0 / (1.0 + 100.0 / 3600.0);
        let expected = recency + 1.5 * 0.9; // (10000+8000)/2 / 10000
        assert!(
            (feed[0].score - expected).abs() < 1e-9,
            "score {} != expected {}",
            feed[0].score,
            expected
        );
    }

    /// Share links are absolute and built from the configured base.
    #[sqlx::test]
    async fn test_share_url_is_absolute(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v1", "creator", REF_TS - 100, 10).await;

        let feed = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "https://app.example",
            10,
        )
        .await
        .expect("feed");

        assert_eq!(feed[0].video.share_url, "https://app.example/video/v1");
    }

    /// Trending tags aggregate over the window and order by summed views.
    #[sqlx::test]
    async fn test_trending_tags_window_and_order(pool: SqlitePool) {
        seed_user(&pool, "creator").await;
        // Fresh videos inside the 24h window.
        seed_video(&pool, "v1", "creator", REF_TS - 3600, 10).await;
        seed_video(&pool, "v2", "creator", REF_TS - 7200, 10).await;
        // Old video outside the window.
        seed_video(&pool, "v-old", "creator", REF_TS - 48 * 3600, 10).await;

        seed_tag(&pool, "v1", "skate").await;
        seed_tag(&pool, "v2", "skate").await;
        seed_tag(&pool, "v1", "berlin").await;
        seed_tag(&pool, "v-old", "ancient").await;

        seed_stats(&pool, "v1", 100, 0, 0, 0).await;
        seed_stats(&pool, "v2", 30, 0, 0, 0).await;
        seed_stats(&pool, "v-old", 5000, 0, 0, 0).await;

        let trends = get_trending_tags(&pool, REF_TS - 24 * 3600, 10)
            .await
            .expect("trends");

        let tags: Vec<_> = trends.iter().map(|t| t.tag.as_str()).collect();
        assert_eq!(
            tags,
            vec!["skate", "berlin"],
            "ordered by summed views, window excludes old"
        );
        assert_eq!(trends[0].video_count, 2);
        assert_eq!(trends[0].view_count, 130);
        assert_eq!(trends[1].view_count, 100);
    }

    /// Search matches title, description and tags; keyset pagination on
    /// `(created_at, id)` stays duplicate-free for identical timestamps.
    #[sqlx::test]
    async fn test_search_matches_and_paginates(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v1", "creator", REF_TS - 100, 10).await;
        seed_video(&pool, "v2", "creator", REF_TS - 100, 10).await;
        seed_video(&pool, "v3", "creator", REF_TS - 100, 10).await;
        seed_tag(&pool, "v1", "kickflip").await;
        // v2 matches via description, v3 not at all.
        sqlx::query!("UPDATE videos SET description = 'kickflip tutorial' WHERE id = 'v2'")
            .execute(&pool)
            .await
            .expect("update description");
        sqlx::query!("UPDATE videos SET title = 'Other' WHERE id = 'v3'")
            .execute(&pool)
            .await
            .expect("update title");

        let pattern = "%kickflip%";
        let page1 = search_videos(&pool, "viewer", pattern, None, "http://test", 1)
            .await
            .expect("page1");
        assert_eq!(page1.len(), 1);

        let last = &page1[0];
        let created_at: i64 =
            sqlx::query_scalar!("SELECT created_at FROM videos WHERE id = ?", last.id)
                .fetch_one(&pool)
                .await
                .expect("created_at");
        let page2 = search_videos(
            &pool,
            "viewer",
            pattern,
            Some((created_at, &last.id)),
            "http://test",
            10,
        )
        .await
        .expect("page2");

        let mut ids: Vec<String> = page1
            .iter()
            .chain(page2.iter())
            .map(|v| v.id.clone())
            .collect();
        ids.sort();
        assert_eq!(ids, vec!["v1", "v2"], "both matches, no duplicates");
    }

    /// Top-5 private accounts: the ranked feed hides a private creator's videos
    /// from strangers, but keeps them for the owner and approved followers.
    #[sqlx::test]
    async fn test_ranked_feed_filters_private_accounts(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v-private", "creator", REF_TS - 100, 10).await;
        seed_private(&pool, "creator").await;

        let stranger_feed = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("stranger feed");
        assert!(
            stranger_feed
                .iter()
                .all(|entry| entry.video.id != "v-private"),
            "strangers must not see private-account videos in the feed"
        );

        seed_follow(&pool, "viewer", "creator", REF_TS - 500).await;
        let follower_feed = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("follower feed");
        assert!(
            follower_feed
                .iter()
                .any(|entry| entry.video.id == "v-private"),
            "approved followers must see the private video"
        );

        let owner_feed = get_ranked_feed(
            &pool,
            "creator",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("owner feed");
        assert!(
            owner_feed.iter().any(|entry| entry.video.id == "v-private"),
            "the owner always sees their own videos"
        );
    }

    /// Search hides private-account hits from strangers; followers get them.
    #[sqlx::test]
    async fn test_search_filters_private_accounts(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v-private", "creator", REF_TS - 100, 10).await;
        seed_private(&pool, "creator").await;

        let pattern = "%Video%";
        let stranger_hits = search_videos(&pool, "viewer", pattern, None, "http://test", 10)
            .await
            .expect("stranger search");
        assert!(
            stranger_hits.is_empty(),
            "private-account videos must not surface in search"
        );

        seed_follow(&pool, "viewer", "creator", REF_TS - 500).await;
        let follower_hits = search_videos(&pool, "viewer", pattern, None, "http://test", 10)
            .await
            .expect("follower search");
        assert_eq!(follower_hits.len(), 1);
        assert_eq!(follower_hits[0].id, "v-private");
    }

    /// Saved/liked lists apply the same private-account gate as the feed.
    #[sqlx::test]
    async fn test_saved_and_liked_lists_filter_private_creators(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v-private", "creator", REF_TS - 100, 10).await;
        seed_private(&pool, "creator").await;
        seed_saved(&pool, "viewer", "v-private", 100).await;
        seed_like(&pool, "viewer", "v-private", 100).await;

        let saved = list_saved_videos(&pool, "viewer", None, "http://test", 10)
            .await
            .expect("saved");
        assert!(
            saved.is_empty(),
            "locked private videos leave the saved list"
        );
        let liked = list_liked_videos(&pool, "viewer", None, "http://test", 10)
            .await
            .expect("liked");
        assert!(
            liked.is_empty(),
            "locked private videos leave the liked list"
        );

        seed_follow(&pool, "viewer", "creator", REF_TS - 500).await;
        let saved = list_saved_videos(&pool, "viewer", None, "http://test", 10)
            .await
            .expect("saved as follower");
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].video.id, "v-private");
        let liked = list_liked_videos(&pool, "viewer", None, "http://test", 10)
            .await
            .expect("liked as follower");
        assert_eq!(liked.len(), 1);
        assert_eq!(liked[0].video.id, "v-private");
    }

    /// The save counter from `video_stats` is exposed on every video DTO:
    /// ranked feed, discover search, saved list and liked list.
    #[sqlx::test]
    async fn test_save_count_is_exposed_in_feed_search_and_lists(pool: SqlitePool) {
        seed_user(&pool, "viewer").await;
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v-counter", "creator", REF_TS - 100, 10).await;
        seed_tag(&pool, "v-counter", "counted").await;
        seed_stats(&pool, "v-counter", 0, 0, 0, 3).await;
        seed_saved(&pool, "viewer", "v-counter", 100).await;
        seed_like(&pool, "viewer", "v-counter", 100).await;

        let feed = get_ranked_feed(
            &pool,
            "viewer",
            false,
            FeedWeights::default(),
            REF_TS,
            None,
            "http://test",
            10,
        )
        .await
        .expect("feed");
        assert_eq!(feed[0].video.saves_count, 3, "feed exposes savesCount");

        let hits = search_videos(&pool, "viewer", "%counted%", None, "http://test", 10)
            .await
            .expect("search");
        assert_eq!(hits[0].saves_count, 3, "search exposes savesCount");

        let saved = list_saved_videos(&pool, "viewer", None, "http://test", 10)
            .await
            .expect("saved list");
        assert_eq!(
            saved[0].video.saves_count, 3,
            "saved list exposes savesCount"
        );

        let liked = list_liked_videos(&pool, "viewer", None, "http://test", 10)
            .await
            .expect("liked list");
        assert_eq!(
            liked[0].video.saves_count, 3,
            "liked list exposes savesCount"
        );
    }

    /// Trends have no viewer context: private-account videos are excluded
    /// entirely.
    #[sqlx::test]
    async fn test_trending_tags_exclude_private_accounts(pool: SqlitePool) {
        seed_user(&pool, "creator").await;
        seed_video(&pool, "v-private", "creator", REF_TS - 100, 10).await;
        seed_tag(&pool, "v-private", "secret").await;
        seed_private(&pool, "creator").await;

        let trends = get_trending_tags(&pool, REF_TS - 1000, 10)
            .await
            .expect("trends");
        assert!(
            trends.is_empty(),
            "private-account tags must not trend: {trends:?}"
        );
    }
}

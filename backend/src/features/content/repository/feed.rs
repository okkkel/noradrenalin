use sqlx::SqlitePool;
use tracing::{debug, instrument};

use crate::features::content::types::{FeedVideo, VideoAuthor};

use super::common::{
    INTEREST_WEIGHT, RECENCY_WEIGHT, build_share_url, format_created_at, split_tags,
};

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

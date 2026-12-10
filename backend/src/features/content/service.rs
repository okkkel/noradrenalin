use sqlx::SqlitePool;

use crate::core::config::Config;
use crate::core::error::AppError;
use crate::features::content::repository::{self, ScoreCursor};
use crate::features::content::types::{
    DiscoverSearchQuery, FeedMode, FeedQuery, FeedResponse, FeedVideo, TrendItem, TrendsQuery,
    TrendsResponse,
};

/// Default/maximum page size of the ranked feed.
const DEFAULT_FEED_LIMIT: i64 = 10;
const MAX_FEED_LIMIT: i64 = 50;

/// Default/maximum page size of the discover search.
const DEFAULT_SEARCH_LIMIT: i64 = 20;
const MAX_SEARCH_LIMIT: i64 = 50;

/// Number of trending tags returned.
const TRENDS_LIMIT: i64 = 10;

/// Default/clamped window of `GET /api/feed/discover/trends` (1h … 30d).
const DEFAULT_WINDOW_SECS: i64 = 24 * 3600;
const MIN_WINDOW_SECS: i64 = 3600;
const MAX_WINDOW_SECS: i64 = 30 * 24 * 3600;

/// Ranked "For You"/"Following" feed with keyset pagination.
///
/// The cursor is `"<ref_ts>:<score>:<video_id>"`; `ref_ts` freezes the scoring
/// reference time for the whole scroll session (see `ScoreCursor`). Unknown or
/// stale cursors fall back to a fresh first page instead of erroring.
pub async fn get_feed(
    pool: &SqlitePool,
    config: &Config,
    viewer_id: &str,
    query: FeedQuery,
) -> Result<FeedResponse, AppError> {
    let limit = query
        .limit
        .unwrap_or(DEFAULT_FEED_LIMIT)
        .clamp(1, MAX_FEED_LIMIT);
    let share_base = share_base(config);

    let now = chrono::Utc::now().timestamp();
    let cursor = match query.cursor.as_deref().map(parse_score_cursor) {
        Some(Some(cursor)) => Some(cursor),
        Some(None) => {
            tracing::warn!("Feed cursor could not be parsed – serving a fresh first page");
            None
        }
        None => None,
    };
    let ref_ts = cursor.as_ref().map(|cursor| cursor.ref_ts).unwrap_or(now);
    let following_only = matches!(query.mode, Some(FeedMode::Following));

    let mut entries = repository::get_ranked_feed(
        pool,
        viewer_id,
        following_only,
        ref_ts,
        cursor.as_ref(),
        &share_base,
        limit + 1,
    )
    .await?;

    // Re-ranking stage (TikTok-style): diversity (max 2 per creator) +
    // exploration (epsilon-greedy: every 5th slot from long-tail).
    let max_score = entries.first().map(|e| e.score).unwrap_or(1.0);
    let long_tail_threshold = max_score * 0.3;
    let long_tail: Vec<usize> = entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.score >= long_tail_threshold)
        .map(|(i, _)| i)
        .collect();

    let mut reranked: Vec<repository::ScoredFeedVideo> = Vec::with_capacity(entries.len());
    let mut creator_counts: std::collections::HashMap<String, usize> =
        std::collections::HashMap::new();
    let mut used: std::collections::HashSet<usize> = std::collections::HashSet::new();

    // Simple deterministic pseudo-random for exploration slot selection.
    let seed = viewer_id
        .bytes()
        .fold(0u64, |acc, b| acc.wrapping_mul(31).wrapping_add(b as u64)) as usize;

    let mut i = 0;
    while reranked.len() < entries.len() && i < entries.len() * 2 {
        // Exploration slot: every 5th position (0-indexed: 4, 9, 14, ...)
        if reranked.len() > 0 && (reranked.len() + 1) % 5 == 0 && !long_tail.is_empty() {
            // Pick from long-tail deterministically
            let idx = (seed + reranked.len() * 7) % long_tail.len();
            let candidate_idx = long_tail[idx];
            if !used.contains(&candidate_idx) {
                let creator = &entries[candidate_idx].video.author.id;
                let count = creator_counts.get(creator).copied().unwrap_or(0);
                if count < 2 {
                    used.insert(candidate_idx);
                    *creator_counts.entry(creator.clone()).or_insert(0) += 1;
                    reranked.push(entries[candidate_idx].clone());
                    i += 1;
                    continue;
                }
            }
        }

        // Normal: pick next best not used, respecting diversity
        let mut found = false;
        for (j, entry) in entries.iter().enumerate() {
            if used.contains(&j) {
                continue;
            }
            let creator = &entry.video.author.id;
            let count = creator_counts.get(creator).copied().unwrap_or(0);
            if count >= 2 {
                continue;
            }
            used.insert(j);
            *creator_counts.entry(creator.clone()).or_insert(0) += 1;
            reranked.push(entry.clone());
            found = true;
            break;
        }
        if !found {
            // No more eligible entries
            break;
        }
        i += 1;
    }

    // Backfill: keep the creator cap a preference, not a hard limit. When
    // only a few creators have content (e.g. freshly seeded platforms), a
    // strict cap starves the feed and leaves the viewer with a handful of
    // videos. Fill the remaining slots with the best unused entries instead.
    if reranked.len() < entries.len() {
        for (j, entry) in entries.iter().enumerate() {
            if reranked.len() >= entries.len() {
                break;
            }
            if used.contains(&j) {
                continue;
            }
            used.insert(j);
            reranked.push(entry.clone());
        }
    }

    // Replace entries with reranked
    entries = reranked;

    let next_cursor = if entries.len() as i64 > limit {
        entries.pop();
        entries
            .last()
            .map(|entry| encode_score_cursor(ref_ts, entry.score, &entry.video.id))
    } else {
        None
    };

    Ok(FeedResponse {
        videos: entries.into_iter().map(|entry| entry.video).collect(),
        next_cursor,
    })
}

/// Non-personal discover grid: the same score order, first page only.
pub async fn get_discover(
    pool: &SqlitePool,
    config: &Config,
    viewer_id: &str,
) -> Result<Vec<FeedVideo>, AppError> {
    let ref_ts = chrono::Utc::now().timestamp();
    let entries = repository::get_ranked_feed(
        pool,
        viewer_id,
        false,
        ref_ts,
        None,
        &share_base(config),
        20,
    )
    .await?;

    Ok(entries.into_iter().map(|entry| entry.video).collect())
}

/// Full-text-ish search over title, description and tags (newest first).
///
/// An empty `q` yields an empty page; invalid cursors fall back to the first
/// page. LIKE wildcards in the query are escaped (`ESCAPE '\'`).
pub async fn search_videos(
    pool: &SqlitePool,
    config: &Config,
    viewer_id: &str,
    query: DiscoverSearchQuery,
) -> Result<FeedResponse, AppError> {
    let Some(q) = query.q.as_deref().map(str::trim).filter(|q| !q.is_empty()) else {
        return Ok(FeedResponse {
            videos: Vec::new(),
            next_cursor: None,
        });
    };

    let limit = query
        .limit
        .unwrap_or(DEFAULT_SEARCH_LIMIT)
        .clamp(1, MAX_SEARCH_LIMIT);
    let pattern = format!("%{}%", crate::core::validation::escape_like(q));
    let share_base = share_base(config);

    let cursor = query.cursor.as_deref().and_then(parse_search_cursor);
    if query.cursor.is_some() && cursor.is_none() {
        tracing::warn!("Discover search cursor could not be parsed – serving a fresh first page");
    }

    let mut videos = repository::search_videos(
        pool,
        viewer_id,
        &pattern,
        cursor.as_ref().map(|(ts, id)| (*ts, id.as_str())),
        &share_base,
        limit + 1,
    )
    .await?;

    let next_cursor = if videos.len() as i64 > limit {
        videos.pop();
        videos.last().map(|video| {
            let created_at = created_at_epoch(&video.created_at);
            encode_search_cursor(created_at, &video.id)
        })
    } else {
        None
    };

    Ok(FeedResponse {
        videos,
        next_cursor,
    })
}

/// Trending tags of the requested window (`24h` default, clamped 1h…30d).
pub async fn get_trends(pool: &SqlitePool, query: TrendsQuery) -> Result<TrendsResponse, AppError> {
    let window_secs = parse_window_secs(query.window.as_deref());
    let since_ts = chrono::Utc::now().timestamp() - window_secs;

    let trends: Vec<TrendItem> =
        repository::get_trending_tags(pool, since_ts, TRENDS_LIMIT).await?;

    Ok(TrendsResponse { trends })
}

/// Absolute share-link base URL (fallback + one-time warn in the repository).
fn share_base(config: &Config) -> String {
    repository::resolve_public_base_url(config.public_app_url.as_deref())
}

/// `"<ref_ts>:<score>:<video_id>"`.
fn encode_score_cursor(ref_ts: i64, score: f64, video_id: &str) -> String {
    format!("{ref_ts}:{score}:{video_id}")
}

fn parse_score_cursor(raw: &str) -> Option<ScoreCursor> {
    let mut parts = raw.splitn(3, ':');
    let ref_ts = parts.next()?.parse::<i64>().ok()?;
    let score = parts.next()?.parse::<f64>().ok()?;
    let video_id = parts.next()?;

    if video_id.is_empty() || !score.is_finite() {
        return None;
    }

    Some(ScoreCursor {
        ref_ts,
        score,
        video_id: video_id.to_string(),
    })
}

/// `"<created_at>:<video_id>"`.
fn encode_search_cursor(created_at: i64, video_id: &str) -> String {
    format!("{created_at}:{video_id}")
}

fn parse_search_cursor(raw: &str) -> Option<(i64, String)> {
    let (created_at, video_id) = raw.split_once(':')?;
    let created_at = created_at.parse::<i64>().ok()?;

    if video_id.is_empty() {
        return None;
    }

    Some((created_at, video_id.to_string()))
}

/// Parses `window=<n>h|<n>d` (default 24h, clamped to 1h…30d).
fn parse_window_secs(raw: Option<&str>) -> i64 {
    let Some(raw) = raw.map(str::trim).filter(|raw| !raw.is_empty()) else {
        return DEFAULT_WINDOW_SECS;
    };
    if !raw.is_ascii() {
        return DEFAULT_WINDOW_SECS;
    }

    let (digits, unit) = raw.split_at(raw.len() - 1);
    let multiplier = match unit {
        "h" => 3600,
        "d" => 24 * 3600,
        _ => return DEFAULT_WINDOW_SECS,
    };
    let Ok(value) = digits.parse::<i64>() else {
        return DEFAULT_WINDOW_SECS;
    };

    value
        .saturating_mul(multiplier)
        .clamp(MIN_WINDOW_SECS, MAX_WINDOW_SECS)
}

/// Escapes LIKE wildcards so user input matches literally (`ESCAPE '\'`).

/// Parses an RFC3339 timestamp back to epoch seconds (for cursor round-trips).
fn created_at_epoch(created_at: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(created_at)
        .map(|dt| dt.timestamp())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::SqlitePool;

    #[test]
    fn test_score_cursor_roundtrip() {
        let encoded = encode_score_cursor(1_760_000_000, 2.25, "video-1");
        let decoded = parse_score_cursor(&encoded).expect("cursor parses");
        assert_eq!(decoded.ref_ts, 1_760_000_000);
        assert_eq!(decoded.score, 2.25);
        assert_eq!(decoded.video_id, "video-1");
    }

    #[test]
    fn test_score_cursor_rejects_garbage() {
        assert!(parse_score_cursor("").is_none());
        assert!(parse_score_cursor("123").is_none());
        assert!(parse_score_cursor("abc:1.0:v1").is_none());
        assert!(parse_score_cursor("123:nan:v1").is_none());
        assert!(parse_score_cursor("123:1.0:").is_none());
        assert!(parse_score_cursor("123:inf:v1").is_none());
    }

    #[test]
    fn test_search_cursor_roundtrip() {
        let encoded = encode_search_cursor(1_760_000_000, "video-1");
        let (created_at, video_id) = parse_search_cursor(&encoded).expect("cursor parses");
        assert_eq!(created_at, 1_760_000_000);
        assert_eq!(video_id, "video-1");
        assert!(parse_search_cursor("not-a-cursor").is_none());
    }

    #[test]
    fn test_window_parsing() {
        assert_eq!(parse_window_secs(None), 24 * 3600);
        assert_eq!(parse_window_secs(Some("")), 24 * 3600);
        assert_eq!(parse_window_secs(Some("2h")), 2 * 3600);
        assert_eq!(parse_window_secs(Some("3d")), 3 * 24 * 3600);
        // Clamps.
        assert_eq!(parse_window_secs(Some("100000h")), MAX_WINDOW_SECS);
        assert_eq!(parse_window_secs(Some("0d")), MIN_WINDOW_SECS);
        // Garbage falls back to the default.
        assert_eq!(parse_window_secs(Some("24")), 24 * 3600);
        assert_eq!(parse_window_secs(Some("24w")), 24 * 3600);
        assert_eq!(parse_window_secs(Some("üü")), 24 * 3600);
    }

    #[test]
    fn test_escape_like() {
        assert_eq!(crate::core::validation::escape_like("100%"), "100\\%");
        assert_eq!(
            crate::core::validation::escape_like("under_score"),
            "under\\_score"
        );
        assert_eq!(
            crate::core::validation::escape_like("back\\slash"),
            "back\\\\slash"
        );
    }

    #[sqlx::test]
    async fn feed_backfills_full_pages_when_all_videos_share_one_creator(pool: SqlitePool) {
        let creator_id = "single-creator";
        sqlx::query(
            "INSERT INTO users (id, google_id, email, name, username) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(creator_id)
        .bind("google-single-creator")
        .bind("creator@example.com")
        .bind("Creator")
        .bind("creator")
        .execute(&pool)
        .await
        .expect("seed creator");

        for index in 0..30 {
            let id = format!("video-{index:02}");
            sqlx::query(
                r#"
                INSERT INTO videos
                    (id, creator_id, title, hashtags, raw_file_key, status, visibility, created_at, updated_at)
                VALUES (?, ?, ?, '[]', ?, 'ready', 'public', 2000000000, 2000000000)
                "#,
            )
            .bind(&id)
            .bind(creator_id)
            .bind(format!("Video {index}"))
            .bind(format!("raw/{id}.mp4"))
            .execute(&pool)
            .await
            .expect("seed video");
        }

        let config = crate::features::interactions::tests::test_config();
        let mut cursor = None;
        let mut ids = Vec::new();
        loop {
            let page = get_feed(
                &pool,
                &config,
                "viewer",
                FeedQuery {
                    cursor,
                    limit: Some(10),
                    mode: None,
                },
            )
            .await
            .expect("feed page");

            ids.extend(page.videos.into_iter().map(|video| video.id));
            cursor = page.next_cursor;
            if cursor.is_none() {
                break;
            }
        }

        assert_eq!(
            ids.len(),
            30,
            "the diversity preference must not starve the feed"
        );
        let unique: std::collections::HashSet<_> = ids.iter().collect();
        assert_eq!(unique.len(), 30, "pagination must not duplicate videos");
    }
}

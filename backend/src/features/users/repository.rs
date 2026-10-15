use sqlx::SqlitePool;
use tracing::{debug, info, instrument};

use crate::features::content::types::{FeedVideo, VideoAuthor};
use crate::features::users::types::UserProfile;

/// Finds a user by ID and returns their public profile.
#[instrument(skip(pool), fields(user_id = %user_id))]
pub async fn find_user_profile_by_id(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<Option<UserProfile>, sqlx::Error> {
    debug!("Users repository: Fetching public user profile");

    let row = sqlx::query!(
        r#"
        SELECT
            u.id,
            u.username,
            u.name as display_name,
            u.email,
            u.picture_url as avatar_url,
            u.created_at,
            COALESCE((
                SELECT COUNT(*)
                FROM videos v
                WHERE v.creator_id = u.id
                  AND v.status = 'ready'
                  AND v.visibility = 'public'
            ), 0) as videos_count
        FROM users u
        WHERE u.id = ?
        "#,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    let result = row.map(|r| UserProfile {
        id: r.id,
        username: r.username,
        display_name: r.display_name,
        email: Some(r.email),
        avatar_url: r.avatar_url,
        created_at: parse_created_at(&r.created_at),
        videos_count: r.videos_count,
    });

    if result.is_some() {
        debug!(user_id = %user_id, "Users repository: Public profile found");
    } else {
        debug!(user_id = %user_id, "Users repository: Public profile not found");
    }

    Ok(result)
}

/// Finds a user by ID and returns their full profile (includes email for authenticated user).
#[instrument(skip(pool), fields(user_id = %user_id))]
pub async fn find_user_profile_by_id_full(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<Option<UserProfile>, sqlx::Error> {
    debug!("Users repository: Fetching full user profile");

    let row = sqlx::query!(
        r#"
        SELECT
            u.id,
            u.username,
            u.name as display_name,
            u.email,
            u.picture_url as avatar_url,
            u.created_at,
            COALESCE((
                SELECT COUNT(*)
                FROM videos v
                WHERE v.creator_id = u.id
                  AND v.status = 'ready'
                  AND v.visibility = 'public'
            ), 0) as videos_count
        FROM users u
        WHERE u.id = ?
        "#,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    let result = row.map(|r| UserProfile {
        id: r.id,
        username: r.username,
        display_name: r.display_name,
        email: Some(r.email),
        avatar_url: r.avatar_url,
        created_at: parse_created_at(&r.created_at),
        videos_count: r.videos_count,
    });

    if result.is_some() {
        debug!(user_id = %user_id, "Users repository: Full profile found");
    } else {
        debug!(user_id = %user_id, "Users repository: Full profile not found");
    }

    Ok(result)
}

fn parse_created_at(created_at: &str) -> String {
    // Try to parse as unix timestamp first
    if let Ok(ts) = created_at.parse::<i64>() {
        chrono::DateTime::from_timestamp(ts, 0)
            .map(|dt| dt.to_rfc3339())
            .unwrap_or_else(|| created_at.to_string())
    } else {
        // Already in RFC3339 or other format, return as-is
        created_at.to_string()
    }
}

/// Internal row type for mapping video query results.
#[derive(Debug)]
struct VideoRow {
    video_id: String,
    title: String,
    description: Option<String>,
    duration_seconds: i64,
    hls_playlist_url: Option<String>,
    thumbnail_url: Option<String>,
    status: String,
    views_count: i64,
    likes_count: i64,
    created_at: i64,
    author_id: String,
    author_name: String,
    author_username: Option<String>,
    author_picture_url: Option<String>,
}

impl VideoRow {
    fn into_feed_video(self) -> FeedVideo {
        let stream_url = self.hls_playlist_url.unwrap_or_default();
        FeedVideo {
            id: self.video_id.clone(),
            title: self.title,
            description: self.description,
            duration_seconds: self.duration_seconds,
            thumbnail_url: self.thumbnail_url,
            stream_url,
            share_url: format!("/video/{}", self.video_id),
            author: VideoAuthor {
                id: self.author_id,
                username: self.author_username,
                display_name: self.author_name,
                avatar_url: self.author_picture_url,
            },
            created_at: chrono::DateTime::from_timestamp(self.created_at, 0)
                .map(|dt| dt.to_rfc3339())
                .unwrap_or_else(|| self.created_at.to_string()),
            status: self.status,
            views_count: self.views_count,
            likes_count: self.likes_count,
        }
    }
}

/// Fetches all videos for a specific user (including non-public statuses for authenticated user).
/// If `is_owner` is true, returns videos with all statuses. Otherwise, only public/ready videos.
#[instrument(skip(pool), fields(user_id = %user_id, is_owner = %is_owner))]
pub async fn get_user_videos(
    pool: &SqlitePool,
    user_id: &str,
    is_owner: bool,
) -> Result<Vec<FeedVideo>, sqlx::Error> {
    debug!("Users repository: Fetching user videos");

    let rows: Vec<VideoRow> = if is_owner {
        sqlx::query_as!(
            VideoRow,
            r#"
            SELECT
                v.id as video_id,
                v.title,
                v.description,
                v.duration_seconds,
                v.hls_playlist_url,
                v.thumbnail_url,
                v.status,
                v.views_count,
                v.likes_count,
                v.created_at,
                u.id as author_id,
                u.name as author_name,
                u.username as author_username,
                u.picture_url as author_picture_url
            FROM videos v
            JOIN users u ON u.id = v.creator_id
            WHERE v.creator_id = ?
            ORDER BY v.created_at DESC
            "#,
            user_id
        )
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query_as!(
            VideoRow,
            r#"
            SELECT
                v.id as video_id,
                v.title,
                v.description,
                v.duration_seconds,
                v.hls_playlist_url,
                v.thumbnail_url,
                v.status,
                v.views_count,
                v.likes_count,
                v.created_at,
                u.id as author_id,
                u.name as author_name,
                u.username as author_username,
                u.picture_url as author_picture_url
            FROM videos v
            JOIN users u ON u.id = v.creator_id
            WHERE v.creator_id = ?
              AND v.status = 'ready'
              AND v.visibility = 'public'
            ORDER BY v.created_at DESC
            "#,
            user_id
        )
        .fetch_all(pool)
        .await?
    };

    let count = rows.len();
    debug!(user_id = %user_id, is_owner = %is_owner, video_count = %count, "Users repository: User videos fetched");

    Ok(rows.into_iter().map(VideoRow::into_feed_video).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::SqlitePool;

    // These tests require a database connection and are meant to be run with a test database.
    // They are included here for documentation purposes.
    #[ignore]
    #[sqlx::test]
    async fn test_find_user_profile_by_id(pool: SqlitePool) {
        // Setup test user and query
        let result = find_user_profile_by_id(&pool, "non-existent").await.unwrap();
        assert!(result.is_none());
    }
}
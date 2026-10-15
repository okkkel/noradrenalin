use crate::core::types::Video;
use sqlx::SqlitePool;

pub async fn insert_video(pool: &SqlitePool, video: &Video) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO videos (
            id, creator_id, title, description, hashtags, visibility,
            allow_comments, language, category, tags, status, raw_file_key,
            hls_playlist_url, thumbnail_url, views_count, likes_count,
            duration_seconds, error_message,
            created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
        video.id.to_string(),
        video.creator_id.to_string(),
        video.title,
        video.description,
        serde_json::to_string(&video.hashtags).unwrap_or_default(),
        serde_json::to_string(&video.visibility)
            .unwrap_or_default()
            .replace('"', ""),
        video.allow_comments as i32,
        video.language,
        video.category,
        video.tags,
        serde_json::to_string(&video.status)
            .unwrap_or_default()
            .replace('"', ""),
        video.raw_file_key,
        video.hls_playlist_url,
        video.thumbnail_url,
        video.views_count,
        video.likes_count,
        video.duration_seconds,
        video.error_message,
        video.created_at,
        video.updated_at
    )
    .execute(pool)
    .await?;

    Ok(())
}

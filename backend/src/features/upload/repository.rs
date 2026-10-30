use std::collections::HashSet;

use crate::core::types::Video;
use sqlx::{SqliteConnection, SqlitePool};

/// Normalizes one hashtag following the frozen `video_tags` convention:
/// trim, lowercase, strip leading `#`, drop empty values.
pub fn normalize_hashtag(raw: &str) -> Option<String> {
    let normalized = raw.trim().to_lowercase();
    let normalized = normalized.trim_start_matches('#').trim();
    if normalized.is_empty() {
        None
    } else {
        Some(normalized.to_string())
    }
}

/// Normalizes a list of hashtags (order-preserving, de-duplicated).
pub fn normalize_hashtags(raw: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for tag in raw {
        if let Some(normalized) = normalize_hashtag(tag) {
            if seen.insert(normalized.clone()) {
                result.push(normalized);
            }
        }
    }
    result
}

/// Inserts the video row plus its normalized `video_tags` rows.
///
/// `video_tags` is the source of truth for feed score/trends/user interests
/// (agent A reads it, agent C writes it on upload — wave-0 contract).
pub async fn insert_video(pool: &SqlitePool, video: &Video) -> Result<(), sqlx::Error> {
    let mut tx = crate::core::db::begin_write(pool).await?;
    insert_video_conn(&mut tx, video).await?;
    tx.commit().await
}

/// Same as [`insert_video`] but inside a caller-provided transaction.
pub async fn insert_video_conn(
    conn: &mut SqliteConnection,
    video: &Video,
) -> Result<(), sqlx::Error> {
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
    .execute(&mut *conn)
    .await?;

    for tag in normalize_hashtags(&video.hashtags) {
        sqlx::query!(
            r#"
            INSERT OR IGNORE INTO video_tags (video_id, tag)
            VALUES (?, ?)
            "#,
            video.id.to_string(),
            tag,
        )
        .execute(&mut *conn)
        .await?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_hashtag() {
        assert_eq!(
            normalize_hashtag("  #RustLang "),
            Some("rustlang".to_string())
        );
        assert_eq!(normalize_hashtag("##Tag"), Some("tag".to_string()));
        assert_eq!(normalize_hashtag("plain"), Some("plain".to_string()));
        assert_eq!(normalize_hashtag("   "), None);
        assert_eq!(normalize_hashtag("#"), None);
    }

    #[test]
    fn test_normalize_hashtags_dedupes_preserving_order() {
        let raw = vec![
            "#Rust".to_string(),
            " rust ".to_string(),
            String::new(),
            "#".to_string(),
            "Feed".to_string(),
        ];
        assert_eq!(
            normalize_hashtags(&raw),
            vec!["rust".to_string(), "feed".to_string()]
        );
    }
}

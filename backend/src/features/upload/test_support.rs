//! Shared fixtures for the agent-C integration tests (uploads, processing, chat).
//!
//! Only compiled under `#[cfg(test)]`. Database fixtures use
//! `#[sqlx::test(migrations = "./migrations")]` pools; [`test_state`] wraps such
//! a pool in a full [`AppState`] with local-only defaults (no R2 credentials,
//! no moderation models) so handlers/services can be exercised directly.

use std::sync::Arc;

use sqlx::SqlitePool;
use uuid::Uuid;

use crate::core::config::{AppState, Config};
use crate::core::storage::R2Client;
use crate::features::chat::ChatHub;

/// Builds a [`Config`] with local-only defaults pointing at a throwaway directory.
pub fn test_config() -> Config {
    let base_dir = std::env::temp_dir().join(format!("swipe-agent-c-test-{}", Uuid::new_v4()));

    let mut config: Config = config::Config::builder()
        .set_default("host", "127.0.0.1")
        .unwrap()
        .set_default("port", 0)
        .unwrap()
        .set_default("database_url", "sqlite::memory:")
        .unwrap()
        .set_default("jwt_secret", "agent-c-test-secret")
        .unwrap()
        .set_default("base_dir", base_dir.to_string_lossy().to_string())
        .unwrap()
        .set_default("max_file_size_mb", 10)
        .unwrap()
        .set_default("google_client_id", "test-client")
        .unwrap()
        .set_default("jwt_access_expiration_minutes", 15)
        .unwrap()
        .set_default("jwt_refresh_expiration_days", 7)
        .unwrap()
        .build()
        .unwrap()
        .try_deserialize()
        .unwrap();

    config.storage_dir = config.base_dir.join("storage");
    config.upload_dir = config.storage_dir.join("uploads");
    // Deterministic local media base for tests that assert generated URLs.
    config.local_media_base_url = "http://localhost:8000/media".to_string();
    config
}

/// Wraps a test pool in an [`AppState`] with local-only infrastructure.
pub async fn test_state(pool: SqlitePool) -> AppState {
    test_state_with_config(pool, test_config()).await
}

/// Like [`test_state`] but with a caller-provided [`Config`]
/// (e.g. remote R2 mode or a specific local media base URL).
pub async fn test_state_with_config(pool: SqlitePool, config: Config) -> AppState {
    let r2_client = Arc::new(R2Client::new(&config).await);
    let (processing_queue, _rx) = tokio::sync::mpsc::channel(4);
    let (job_events, _) = tokio::sync::broadcast::channel(16);

    AppState {
        db: pool,
        google_client: google_oauth::AsyncClient::new(&config.google_client_id),
        config,
        r2_client,
        processing_queue,
        job_events,
        chat_hub: Arc::new(ChatHub::new()),
        #[cfg(feature = "moderation")]
        moderator: None,
        #[cfg(feature = "moderation")]
        video_moderator: None,
    }
}

/// Inserts a minimal user row.
pub async fn seed_user(pool: &SqlitePool, id: Uuid, name: &str) {
    sqlx::query!(
        r#"
        INSERT INTO users (id, google_id, email, name)
        VALUES (?, ?, ?, ?)
        "#,
        id.to_string(),
        format!("google-{id}"),
        format!("{id}@test.local"),
        name,
    )
    .execute(pool)
    .await
    .expect("failed to seed test user");
}

/// Inserts a minimal video row for a creator.
pub async fn seed_video(pool: &SqlitePool, id: Uuid, creator: Uuid, status: &str) {
    let now = chrono::Utc::now().timestamp();
    sqlx::query!(
        r#"
        INSERT INTO videos (id, creator_id, title, hashtags, raw_file_key, status, created_at, updated_at)
        VALUES (?, ?, 'Test video', '[]', ?, ?, ?, ?)
        "#,
        id.to_string(),
        creator.to_string(),
        format!("raw/{id}.mp4"),
        status,
        now,
        now,
    )
    .execute(pool)
    .await
    .expect("failed to seed test video");
}

use sqlx::SqlitePool;
use uuid::Uuid;

/// Database representation of a multipart upload session.
#[derive(Debug, Clone)]
pub struct UploadSession {
    /// Unique session identifier (UUIDv4).
    pub id: String,
    /// Owner user ID.
    pub user_id: String,
    /// S3/R2 object key for the upload.
    pub object_key: String,
    /// S3/R2 multipart upload ID.
    pub s3_upload_id: String,
    /// MIME content type of the video.
    pub content_type: String,
    /// Total file size in bytes.
    pub file_size: i64,
    /// Size of each part in bytes (except last).
    pub part_size: i64,
    /// Total number of parts.
    pub part_count: i64,
    /// Session status: "initiated", "completed", "aborted", "expired", "purged".
    pub status: String,
    /// Creation timestamp (Unix seconds).
    pub created_at: i64,
    /// Expiration timestamp (Unix seconds).
    pub expires_at: i64,
}

/// Inserts a new upload session into the database.
pub async fn insert_session(pool: &SqlitePool, session: &UploadSession) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO upload_sessions (
            id, user_id, object_key, s3_upload_id, content_type,
            file_size, part_size, part_count, status, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
        session.id,
        session.user_id,
        session.object_key,
        session.s3_upload_id,
        session.content_type,
        session.file_size,
        session.part_size,
        session.part_count,
        session.status,
        session.created_at,
        session.expires_at
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Retrieves an upload session by ID.
pub async fn get_session(
    pool: &SqlitePool,
    session_id: &str,
) -> Result<Option<UploadSession>, sqlx::Error> {
    sqlx::query_as!(
        UploadSession,
        r#"
        SELECT
            id, user_id, object_key, s3_upload_id, content_type,
            file_size, part_size, part_count, status, created_at, expires_at
        FROM upload_sessions
        WHERE id = ?
        "#,
        session_id
    )
    .fetch_optional(pool)
    .await
}

/// Updates the status of an upload session.
pub async fn update_session_status(
    pool: &SqlitePool,
    session_id: &str,
    status: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        UPDATE upload_sessions SET status = ? WHERE id = ?
        "#,
        status,
        session_id
    )
    .execute(pool)
    .await?;
    Ok(())
}

/// Number of upload sessions the user created since `since` (Unix seconds).
///
/// Backs the per-user upload rate limit without relying on client IPs, which
/// are useless behind a reverse proxy.
pub async fn count_sessions_since(
    pool: &SqlitePool,
    user_id: &str,
    since: i64,
) -> Result<i64, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT COUNT(*) AS "count!: i64"
        FROM upload_sessions
        WHERE user_id = ? AND created_at >= ?
        "#,
        user_id,
        since
    )
    .fetch_one(pool)
    .await?;
    Ok(row.count)
}

/// Replaces the tracked size of a completed session with the actual stored
/// artifact size once processing finished.
///
/// The quota guard counts the declared raw upload while a video is in flight.
/// After transcoding has replaced the raw file with HLS segments, playlist and
/// thumbnail, the artifact size is the real bucket footprint. Updating the row
/// keeps the quota close to reality without a `ListObjects` call (Class A).
pub async fn update_tracked_size(
    pool: &SqlitePool,
    object_key: &str,
    file_size: i64,
) -> Result<u64, sqlx::Error> {
    let result = sqlx::query!(
        r#"
        UPDATE upload_sessions SET file_size = ?
        WHERE object_key = ? AND status = 'completed'
        "#,
        file_size,
        object_key
    )
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

/// Stops counting the session of a purged video against the storage quota.
///
/// Failed or rejected videos delete their raw upload and every derived
/// artifact. The `upload_sessions` row stays for auditing, but its size must
/// no longer consume quota — otherwise every failed upload would permanently
/// shrink the usable storage until the quota blocks all new uploads.
pub async fn mark_purged(pool: &SqlitePool, object_key: &str) -> Result<u64, sqlx::Error> {
    let result = sqlx::query!(
        r#"
        UPDATE upload_sessions SET status = 'purged'
        WHERE object_key = ? AND status = 'completed'
        "#,
        object_key
    )
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

/// Sum of the tracked sizes of all sessions that currently occupy storage:
/// completed uploads plus still-valid in-flight ones.
///
/// Used by the storage-quota guard in remote (R2) mode, where the bucket
/// cannot be listed cheaply: `ListObjects` is a Class A operation and would
/// burn the free tier. Completed rows are updated to the real artifact size
/// after processing and marked `purged` when their files are deleted, so the
/// sum stays close to the actual footprint without any bucket API calls.
pub async fn sum_tracked_file_sizes(pool: &SqlitePool) -> Result<i64, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT COALESCE(SUM(file_size), 0) AS "total!: i64"
        FROM upload_sessions
        WHERE status = 'completed'
           OR (status = 'initiated' AND expires_at > strftime('%s', 'now'))
        "#
    )
    .fetch_one(pool)
    .await?;
    Ok(row.total)
}

/// Marks expired in-flight sessions as `expired` and returns their IDs and
/// object keys so the caller can abort the multipart uploads in storage.
pub async fn expire_stale_sessions(
    pool: &SqlitePool,
) -> Result<Vec<(String, String, String)>, sqlx::Error> {
    let rows = sqlx::query!(
        r#"
        UPDATE upload_sessions
        SET status = 'expired'
        WHERE status = 'initiated' AND expires_at <= strftime('%s', 'now')
        RETURNING id, object_key, s3_upload_id
        "#
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.id, row.object_key, row.s3_upload_id))
        .collect())
}

/// Generates a new unique session ID (UUIDv4).
pub fn new_session_id() -> String {
    Uuid::new_v4().to_string()
}

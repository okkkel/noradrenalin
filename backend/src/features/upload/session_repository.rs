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
    /// Session status: "initiated", "completed", "aborted", "expired".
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

/// Sum of the declared sizes of all tracked multipart sessions (completed
/// uploads plus still-valid in-flight ones).
///
/// Used by the storage-quota guard in remote (R2) mode, where the bucket
/// cannot be listed cheaply: `ListObjects` is a Class A operation and would
/// burn the free tier. The raw source size is a good proxy for the stored HLS
/// output (the transcoder derives it), so the quota check stays conservative
/// without any bucket API calls.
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

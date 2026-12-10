use tracing::{debug, info, warn};
use uuid::Uuid;

use super::jobs::{self, TransitionOutcome, UploadJobStatus};
use super::repository;
use super::session_repository::{self, UploadSession};
use super::types::{
    CompleteUploadRequest, InitiateUploadRequest, InitiateUploadResponse, PresignedPart,
};
use crate::core::config::AppState;
use crate::core::error::{AppError, UploadError};
use crate::core::storage::r2_client::CompletedUploadPart;
use crate::core::types::{Video, VideoStatus, VideoVisibility};

/// Minimum part size for S3/R2 multipart (except last part).
const PART_SIZE_BYTES: u64 = 8 * 1024 * 1024;

const ALLOWED_CONTENT_TYPES: &[&str] = &[
    "video/mp4",
    "video/webm",
    "video/quicktime",
    "video/x-msvideo",
    "video/x-matroska",
    "application/octet-stream",
];

struct PendingVideoMetadata {
    title: String,
    description: Option<String>,
    hashtags: Vec<String>,
    visibility: Option<VideoVisibility>,
    allow_comments: Option<bool>,
    language: Option<String>,
    custom_thumbnail_key: Option<String>,
    category: Option<String>,
    tags: Option<String>,
}

/// Creates a pending video record plus its upload job in one transaction.
///
/// The video is inserted with status `Pending` (mapped to `upload_jobs.status =
/// 'queued'`) and will be picked up by the background processing worker for
/// transcoding and moderation. Writing `videos`, `video_tags`, `upload_jobs`
/// and `upload_job_events` together guarantees the status endpoint and SSE
/// stream never observe a video without its job.
///
/// Until the pipeline flips the video to `ready`, `hls_playlist_url` stays
/// `NULL`; the feed/detail DTOs therefore expose an **empty** `streamUrl` for
/// pending/processing videos and clients must render a "processing" state
/// instead of attempting playback (wave-2 agent B builds it).
async fn create_pending_video(
    state: &AppState,
    metadata: PendingVideoMetadata,
    creator_id: Uuid,
    raw_file_key: String,
) -> Result<(Video, TransitionOutcome), AppError> {
    let now = chrono::Utc::now().timestamp();

    let video = Video {
        id: Uuid::new_v4(),
        creator_id,
        title: metadata.title,
        description: metadata.description,
        hashtags: metadata.hashtags,
        visibility: metadata.visibility.unwrap_or(VideoVisibility::Public),
        allow_comments: metadata.allow_comments.unwrap_or(true),
        language: metadata.language,
        category: metadata.category,
        tags: metadata.tags,
        status: VideoStatus::Pending,
        raw_file_key,
        hls_playlist_url: None,
        // Custom thumbnails arrive as raw object keys; store public URLs so
        // upload status, feed and detail DTOs always expose a loadable URL.
        thumbnail_url: metadata
            .custom_thumbnail_key
            .map(|key| state.r2_client.public_url(&key)),
        views_count: 0,
        likes_count: 0,
        duration_seconds: 0,
        error_message: None,
        created_at: now,
        updated_at: now,
    };

    let mut tx = crate::core::db::begin_write(&state.db).await?;
    repository::insert_video_conn(&mut tx, &video).await?;
    let job_id = jobs::insert_job_conn(
        &mut tx,
        &video.id.to_string(),
        &creator_id.to_string(),
        UploadJobStatus::Queued,
        None,
        now,
    )
    .await?;
    tx.commit().await?;

    let outcome = TransitionOutcome {
        job_id,
        user_id: creator_id.to_string(),
        status: UploadJobStatus::Queued,
        detail: None,
    };
    jobs::publish(state, &outcome);

    Ok((video, outcome))
}

/// Initiates a multipart upload session for a video file.
///
/// Validates the content type and file size, creates an S3/R2 multipart upload,
/// generates presigned URLs for each part, and stores the session in the database.
///
/// # Arguments
/// * `state` - Application state containing DB pool, R2 client, and config.
/// * `user_id` - ID of the authenticated user initiating the upload.
/// * `req` - Upload initiation request with filename, content type, and file size.
///
/// # Returns
/// `InitiateUploadResponse` containing session ID, upload ID, object key, part info, and presigned URLs.
///
/// # Errors
/// Returns `UploadError::FileTooLarge` if file exceeds configured limit,
/// `UploadError::InvalidContentType` for unsupported MIME types,
/// `UploadError::Storage` for R2/S3 communication failures.
pub async fn initiate_multipart_upload(
    state: &AppState,
    user_id: Uuid,
    req: InitiateUploadRequest,
) -> Result<InitiateUploadResponse, AppError> {
    debug!(user_id = %user_id, filename = %req.filename, file_size = req.file_size, content_type = %req.content_type, "Upload service: Initiating multipart upload");

    validate_content_type(&req.content_type)?;
    let max_bytes = (state.config.max_file_size_mb as u64) * 1024 * 1024;
    if req.file_size == 0 || req.file_size > max_bytes {
        warn!(user_id = %user_id, file_size = req.file_size, max_bytes = max_bytes, "Upload service: File size exceeds limit");
        return Err(UploadError::FileTooLarge(state.config.max_file_size_mb).into());
    }

    // Storage quota (0 = unlimited): protects the R2 free tier / local disk.
    let quota_bytes = state.config.storage_quota_mb * 1024 * 1024;
    if quota_bytes > 0 {
        let used = current_storage_usage_bytes(state).await;
        if used.saturating_add(req.file_size) > quota_bytes {
            warn!(
                user_id = %user_id,
                used, quota_bytes, requested = req.file_size,
                "Upload service: Storage quota exhausted"
            );
            return Err(AppError::InsufficientStorage(format!(
                "storage quota of {} MB is exhausted",
                state.config.storage_quota_mb
            )));
        }
    }

    // Per-user upload rate limit (0 = unlimited). Bounds Class A write
    // operations and abuse without depending on client IPs (proxy-safe).
    let rate_limit = state.config.upload_rate_limit_per_minute;
    if rate_limit > 0 {
        let since = chrono::Utc::now().timestamp() - 60;
        match session_repository::count_sessions_since(&state.db, &user_id.to_string(), since).await
        {
            Ok(recent) if recent >= rate_limit as i64 => {
                warn!(user_id = %user_id, recent, rate_limit, "Upload service: Upload rate limit hit");
                return Err(AppError::TooManyRequests(format!(
                    "upload limit of {rate_limit} per minute reached"
                )));
            }
            Ok(_) => {}
            Err(err) => {
                // Fail open: the quota guard still protects storage.
                warn!(error = %err, "Upload service: Could not check upload rate limit");
            }
        }
    }

    // Per-user daily upload limit (0 = unlimited). Keeps a looping client far
    // below the R2 free tier's 1M Class A writes per month even when it stays
    // under the per-minute rate limit.
    let daily_limit = state.config.upload_daily_limit_per_user;
    if daily_limit > 0 {
        let day_start = chrono::Utc::now()
            .date_naive()
            .and_hms_opt(0, 0, 0)
            .expect("midnight is a valid time")
            .and_utc()
            .timestamp();
        match session_repository::count_sessions_since(&state.db, &user_id.to_string(), day_start)
            .await
        {
            Ok(today) if today >= daily_limit as i64 => {
                warn!(user_id = %user_id, today, daily_limit, "Upload service: Daily upload limit hit");
                return Err(AppError::TooManyRequests(format!(
                    "daily upload limit of {daily_limit} reached"
                )));
            }
            Ok(_) => {}
            Err(err) => {
                warn!(error = %err, "Upload service: Could not check daily upload limit");
            }
        }
    }

    let extension = std::path::Path::new(&req.filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp4");
    let object_key = format!("uploads/{user_id}/{}.{}", Uuid::new_v4(), extension);

    let part_size = PART_SIZE_BYTES;
    let part_count = ((req.file_size + part_size - 1) / part_size) as i32;
    if part_count < 1 {
        warn!(user_id = %user_id, file_size = req.file_size, "Upload service: File too small");
        return Err(UploadError::InvalidPayload("file too small".into()).into());
    }

    let s3_upload_id = state
        .r2_client
        .create_multipart_upload(&object_key, &req.content_type)
        .await
        .map_err(|err| {
            tracing::error!(
                user_id = %user_id,
                object_key = %object_key,
                content_type = %req.content_type,
                file_size = req.file_size,
                error = %err,
                error_debug = ?err,
                "Could not initialize multipart upload"
            );
            UploadError::Storage(err.to_string())
        })?;

    let session_id = session_repository::new_session_id();
    let now = chrono::Utc::now().timestamp();
    let session = UploadSession {
        id: session_id.clone(),
        user_id: user_id.to_string(),
        object_key: object_key.clone(),
        s3_upload_id: s3_upload_id.clone(),
        content_type: req.content_type,
        file_size: req.file_size as i64,
        part_size: part_size as i64,
        part_count: part_count as i64,
        status: "initiated".to_string(),
        created_at: now,
        expires_at: now + (state.config.upload_session_ttl_minutes as i64) * 60,
    };
    session_repository::insert_session(&state.db, &session).await?;

    debug!(user_id = %user_id, session_id = %session_id, part_count = %part_count, object_key = %object_key, "Upload service: Session created, generating presigned URLs");

    let mut parts = Vec::with_capacity(part_count as usize);
    for part_number in 1..=part_count {
        let url = state
            .r2_client
            .presign_upload_part(&object_key, &s3_upload_id, part_number, &session_id)
            .await
            .map_err(|err| UploadError::Storage(err.to_string()))?;
        parts.push(PresignedPart { part_number, url });
    }

    info!(user_id = %user_id, session_id = %session_id, object_key = %object_key, part_count = %part_count, "Upload service: Multipart upload initiated successfully");

    Ok(InitiateUploadResponse {
        session_id,
        upload_id: s3_upload_id,
        object_key,
        part_size,
        part_count,
        parts,
        local_mode: !state.r2_client.is_remote(),
    })
}

/// Completes a multipart upload and creates the video record.
///
/// Validates all parts were uploaded with valid ETags, completes the multipart
/// upload in S3/R2, creates a pending video record, and enqueues it for processing.
///
/// # Arguments
/// * `state` - Application state.
/// * `user_id` - Authenticated user ID.
/// * `req` - Completion request with session ID, parts, and video metadata.
///
/// # Returns
/// The created `Video` record with status `Pending`.
///
/// # Errors
/// Returns `UploadError::SessionNotFound` if session doesn't exist or is expired,
/// `UploadError::InvalidPayload` for missing/invalid parts or metadata,
/// `UploadError::Storage` for R2 completion failures,
/// `UploadError::QueueFull` if the processing queue is full.
pub async fn complete_multipart_upload(
    state: &AppState,
    user_id: Uuid,
    req: CompleteUploadRequest,
) -> Result<Video, AppError> {
    debug!(user_id = %user_id, session_id = %req.session_id, part_count = req.parts.len(), "Upload service: Completing multipart upload");

    let session = load_owned_active_session(state, user_id, &req.session_id).await?;

    if req.parts.is_empty() {
        warn!(user_id = %user_id, session_id = %req.session_id, "Upload service: No parts provided for completion");
        return Err(UploadError::InvalidPayload("parts required".into()).into());
    }
    if req.title.trim().is_empty() {
        warn!(user_id = %user_id, session_id = %req.session_id, "Upload service: Empty title provided");
        return Err(UploadError::InvalidPayload("title required".into()).into());
    }
    if req.parts.len() != session.part_count as usize {
        warn!(user_id = %user_id, session_id = %req.session_id, expected_parts = %session.part_count, received_parts = req.parts.len(), "Upload service: Part count mismatch");
        return Err(UploadError::InvalidPayload(format!(
            "exactly {} upload parts are required",
            session.part_count
        ))
        .into());
    }

    let mut completed: Vec<CompletedUploadPart> = req
        .parts
        .iter()
        .map(|p| CompletedUploadPart {
            part_number: p.part_number,
            etag: p.etag.clone(),
        })
        .collect();
    completed.sort_by_key(|p| p.part_number);
    for (index, part) in completed.iter().enumerate() {
        let expected_part_number = (index + 1) as i32;
        if part.part_number != expected_part_number {
            warn!(user_id = %user_id, session_id = %req.session_id, expected = %expected_part_number, received = %part.part_number, "Upload service: Non-contiguous part sequence");
            return Err(UploadError::InvalidPayload(
                "upload parts must be a unique contiguous sequence".into(),
            )
            .into());
        }
        if !state.r2_client.is_remote() && part.etag.is_empty() {
            continue;
        }
        if part.etag.trim().is_empty() {
            warn!(user_id = %user_id, session_id = %req.session_id, part_number = %part.part_number, "Upload service: Missing ETag");
            return Err(UploadError::InvalidPayload(format!(
                "missing ETag for part {}",
                part.part_number
            ))
            .into());
        }
    }

    state
        .r2_client
        .complete_multipart_upload(&session.object_key, &session.s3_upload_id, &completed)
        .await
        .map_err(|err| {
            tracing::error!(user_id = %user_id, session_id = %req.session_id, object_key = %session.object_key, error = %err, "Upload service: Failed to complete multipart upload");
            UploadError::Storage(err.to_string())
        })?;

    session_repository::update_session_status(&state.db, &session.id, "completed").await?;

    let (video, job) = create_pending_video(
        state,
        PendingVideoMetadata {
            title: req.title,
            description: req.description,
            hashtags: req.hashtags,
            visibility: req.visibility,
            allow_comments: req.allow_comments,
            language: req.language,
            custom_thumbnail_key: req.custom_thumbnail_key,
            category: req.category,
            tags: req.tags,
        },
        user_id,
        session.object_key,
    )
    .await?;

    state.processing_queue.send(video.id).await.map_err(|_| {
        warn!(video_id = %video.id, "Upload service: Processing queue full");
        UploadError::QueueFull
    })?;

    info!(
        user_id = %user_id,
        session_id = %req.session_id,
        video_id = %video.id,
        job_id = %job.job_id,
        "Upload service: Multipart upload completed and video queued for processing"
    );

    Ok(video)
}

/// Aborts a multipart upload session.
///
/// Aborts the S3/R2 multipart upload and marks the session as aborted in the database.
///
/// # Arguments
/// * `state` - Application state.
/// * `user_id` - Authenticated user ID.
/// * `session_id` - Session to abort.
///
/// # Errors
/// Returns `UploadError::SessionNotFound` if session doesn't exist or isn't owned by user.
pub async fn abort_multipart_upload(
    state: &AppState,
    user_id: Uuid,
    session_id: &str,
) -> Result<(), AppError> {
    debug!(user_id = %user_id, session_id = %session_id, "Upload service: Aborting multipart upload");

    let session = load_owned_active_session(state, user_id, session_id).await?;
    if let Err(err) = state
        .r2_client
        .abort_multipart_upload(&session.object_key, &session.s3_upload_id)
        .await
    {
        warn!(
            user_id = %user_id,
            session_id = %session_id,
            error = %err,
            "Upload service: Failed to abort multipart upload in storage; marking session aborted locally"
        );
    }
    session_repository::update_session_status(&state.db, &session.id, "aborted").await?;

    info!(user_id = %user_id, session_id = %session_id, "Upload service: Multipart upload aborted");

    Ok(())
}

/// Expires stale multipart sessions and aborts them in remote storage.
///
/// Runs periodically from the background worker. Aborting the multipart upload
/// is what actually frees the invisible storage that half-finished uploads
/// occupy in the bucket; the database rows stay for auditing.
pub async fn cleanup_expired_sessions(state: &AppState) {
    let expired = match session_repository::expire_stale_sessions(&state.db).await {
        Ok(rows) => rows,
        Err(err) => {
            warn!(error = %err, "Upload service: Failed to expire stale sessions");
            return;
        }
    };

    for (session_id, object_key, s3_upload_id) in expired {
        if state.r2_client.is_remote() {
            if let Err(err) = state
                .r2_client
                .abort_multipart_upload(&object_key, &s3_upload_id)
                .await
            {
                warn!(
                    session_id = %session_id,
                    error = %err,
                    "Upload service: Failed to abort stale multipart upload in storage"
                );
            }
        }
        info!(session_id = %session_id, "Upload service: Expired stale upload session");
    }
}

/// Stores a single upload part in local storage mode (development fallback).
///
/// Only available when `R2Client::is_remote()` returns false. Validates part
/// number, size, and stores the part data, returning an ETag.
///
/// # Arguments
/// * `state` - Application state.
/// * `user_id` - Authenticated user ID.
/// * `session_id` - Upload session ID.
/// * `part_number` - 1-based part number.
/// * `body` - Part binary data.
///
/// # Returns
/// ETag string for the stored part.
///
/// # Errors
/// Returns `UploadError::InvalidPayload` for invalid part number or size,
/// `UploadError::Storage` for storage failures.
pub async fn store_local_upload_part(
    state: &AppState,
    user_id: Uuid,
    session_id: &str,
    part_number: i32,
    body: &[u8],
) -> Result<String, AppError> {
    debug!(user_id = %user_id, session_id = %session_id, part_number = %part_number, part_size = body.len(), "Upload service: Storing local upload part");

    if state.r2_client.is_remote() {
        warn!(user_id = %user_id, session_id = %session_id, "Upload service: Local part upload attempted in remote mode");
        return Err(UploadError::InvalidPayload(
            "local part upload is only available in local storage mode".into(),
        )
        .into());
    }
    if part_number < 1 {
        warn!(user_id = %user_id, session_id = %session_id, part_number = %part_number, "Upload service: Invalid part number");
        return Err(UploadError::InvalidPayload("invalid part number".into()).into());
    }

    let session = load_owned_active_session(state, user_id, session_id).await?;
    if part_number as i64 > session.part_count {
        warn!(user_id = %user_id, session_id = %session_id, part_number = %part_number, max_parts = %session.part_count, "Upload service: Part number out of range");
        return Err(UploadError::InvalidPayload("part number out of range".into()).into());
    }
    let max_part_size = session.part_size as usize;
    let expected_size = if part_number == session.part_count as i32 {
        let prior_bytes = (session.part_count - 1) * session.part_size;
        (session.file_size - prior_bytes).max(1) as usize
    } else {
        max_part_size
    };
    if body.is_empty()
        || body.len() > expected_size
        || (part_number < session.part_count as i32 && body.len() != max_part_size)
    {
        warn!(user_id = %user_id, session_id = %session_id, part_number = %part_number, expected_size = %expected_size, actual_size = body.len(), "Upload service: Part size validation failed");
        return Err(UploadError::InvalidPayload(format!(
            "part {part_number} must contain {} to {} bytes",
            if part_number < session.part_count as i32 {
                max_part_size
            } else {
                1
            },
            expected_size
        ))
        .into());
    }

    let etag = state
        .r2_client
        .store_local_part(&session.s3_upload_id, part_number, body)
        .await
        .map_err(|err| {
            tracing::error!(user_id = %user_id, session_id = %session_id, part_number = %part_number, error = %err, "Upload service: Failed to store local part");
            UploadError::Storage(err.to_string())
        })?;

    debug!(user_id = %user_id, session_id = %session_id, part_number = %part_number, etag = %etag, "Upload service: Local part stored successfully");

    Ok(etag)
}

/// Loads and validates an active upload session owned by the given user.
///
/// Checks that the session exists, belongs to the user, has status "initiated",
/// and hasn't expired.
async fn load_owned_active_session(
    state: &AppState,
    user_id: Uuid,
    session_id: &str,
) -> Result<UploadSession, AppError> {
    let session = session_repository::get_session(&state.db, session_id)
        .await?
        .ok_or(UploadError::SessionNotFound)?;

    if session.user_id != user_id.to_string() {
        return Err(UploadError::SessionNotFound.into());
    }
    if session.status != "initiated" {
        return Err(UploadError::SessionInvalid.into());
    }
    let now = chrono::Utc::now().timestamp();
    if session.expires_at < now {
        return Err(UploadError::SessionInvalid.into());
    }
    Ok(session)
}

/// Approximate number of bytes this instance currently stores.
///
/// * Local mode: actual on-disk usage of the storage root (exact, cheap enough
///   for a per-upload check; runs on a blocking thread).
/// * Remote (R2) mode: sum of tracked upload session sizes. This avoids
///   `ListObjects` (Class A) calls entirely, keeping the R2 free tier intact.
async fn current_storage_usage_bytes(state: &AppState) -> u64 {
    if state.r2_client.is_remote() {
        match session_repository::sum_tracked_file_sizes(&state.db).await {
            Ok(bytes) => bytes.max(0) as u64,
            Err(err) => {
                warn!(error = %err, "Upload service: Could not read tracked storage usage");
                0
            }
        }
    } else {
        let root = state.r2_client.local_storage_root().to_path_buf();
        tokio::task::spawn_blocking(move || dir_size_bytes(&root))
            .await
            .unwrap_or(0)
    }
}

/// Recursively sums file sizes below `root`, ignoring unreadable entries.
fn dir_size_bytes(root: &std::path::Path) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_dir() {
                stack.push(entry.path());
            } else if file_type.is_file() {
                if let Ok(meta) = entry.metadata() {
                    total = total.saturating_add(meta.len());
                }
            }
        }
    }
    total
}

fn validate_content_type(content_type: &str) -> Result<(), AppError> {
    let normalized = content_type
        .split(';')
        .next()
        .unwrap_or(content_type)
        .trim();
    if ALLOWED_CONTENT_TYPES
        .iter()
        .any(|allowed| *allowed == normalized)
    {
        Ok(())
    } else {
        Err(UploadError::InvalidContentType(normalized.to_string()).into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::upload::test_support::{seed_user, test_state};
    use sqlx::SqlitePool;

    /// Custom thumbnails must be persisted as public URLs, not raw object keys,
    /// so upload status/feed/detail DTOs always expose a loadable URL.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_pending_video_stores_custom_thumbnail_as_public_url(pool: SqlitePool) {
        let user = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        let state = test_state(pool.clone()).await;

        let (video, _outcome) = create_pending_video(
            &state,
            PendingVideoMetadata {
                title: "Clip".to_string(),
                description: None,
                hashtags: vec![],
                visibility: None,
                allow_comments: None,
                language: None,
                custom_thumbnail_key: Some("videos/custom/thumb.jpg".to_string()),
                category: None,
                tags: None,
            },
            user,
            "uploads/raw.mp4".to_string(),
        )
        .await
        .expect("pending video created");

        let expected = state.r2_client.public_url("videos/custom/thumb.jpg");
        assert_eq!(video.thumbnail_url.as_deref(), Some(expected.as_str()));
        assert!(
            video.hls_playlist_url.is_none(),
            "non-ready videos must not expose a stream URL"
        );

        let stored = sqlx::query_scalar!(
            r#"SELECT thumbnail_url FROM videos WHERE id = ?"#,
            video.id.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(stored.as_deref(), Some(expected.as_str()));
    }

    fn session(
        id: &str,
        user: Uuid,
        file_size: i64,
        status: &str,
        created_at: i64,
        expires_at: i64,
    ) -> UploadSession {
        UploadSession {
            id: id.to_string(),
            user_id: user.to_string(),
            object_key: format!("uploads/{id}.mp4"),
            s3_upload_id: format!("s3-{id}"),
            content_type: "video/mp4".to_string(),
            file_size,
            part_size: PART_SIZE_BYTES as i64,
            part_count: 1,
            status: status.to_string(),
            created_at,
            expires_at,
        }
    }

    /// The quota guard counts completed uploads and still-valid in-flight
    /// sessions, but not expired or aborted ones.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_tracked_storage_sums_only_relevant_sessions(pool: SqlitePool) {
        let user = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        let now = chrono::Utc::now().timestamp();

        for s in [
            session("completed", user, 100, "completed", now - 600, now - 300),
            session("inflight", user, 200, "initiated", now - 10, now + 600),
            session("expired", user, 400, "initiated", now - 600, now - 1),
            session("aborted", user, 800, "aborted", now - 10, now + 600),
            session("purged", user, 1600, "purged", now - 600, now - 300),
        ] {
            session_repository::insert_session(&pool, &s).await.unwrap();
        }

        assert_eq!(
            session_repository::sum_tracked_file_sizes(&pool)
                .await
                .unwrap(),
            300
        );
    }

    /// After processing, the quota accounting uses the actual HLS artifact
    /// size instead of the (now deleted) raw upload. Purging a failed video
    /// releases its session completely.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_processed_and_purged_sessions_stop_counting_raw_sizes(pool: SqlitePool) {
        let user = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        let now = chrono::Utc::now().timestamp();

        let mut processed = session("processed", user, 10_000, "completed", now, now);
        processed.object_key = "uploads/processed.mp4".to_string();
        let mut failed = session("failed", user, 20_000, "completed", now, now);
        failed.object_key = "uploads/failed.mp4".to_string();
        session_repository::insert_session(&pool, &processed)
            .await
            .unwrap();
        session_repository::insert_session(&pool, &failed)
            .await
            .unwrap();

        assert_eq!(
            session_repository::sum_tracked_file_sizes(&pool)
                .await
                .unwrap(),
            30_000
        );

        assert_eq!(
            session_repository::update_tracked_size(&pool, "uploads/processed.mp4", 2_500)
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            session_repository::mark_purged(&pool, "uploads/failed.mp4")
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            session_repository::sum_tracked_file_sizes(&pool)
                .await
                .unwrap(),
            2_500
        );

        // Second purge is a no-op (idempotent).
        assert_eq!(
            session_repository::mark_purged(&pool, "uploads/failed.mp4")
                .await
                .unwrap(),
            0
        );
    }

    /// The per-user upload limit counts only sessions from the last minute and
    /// never other users.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_upload_rate_limit_counter_is_per_user_and_window(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let other = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_user(&pool, other, "Other").await;
        let now = chrono::Utc::now().timestamp();

        for s in [
            session("recent", user, 1, "initiated", now - 5, now + 600),
            session("old", user, 1, "completed", now - 120, now - 60),
            session("other", other, 1, "initiated", now - 5, now + 600),
        ] {
            session_repository::insert_session(&pool, &s).await.unwrap();
        }

        assert_eq!(
            session_repository::count_sessions_since(&pool, &user.to_string(), now - 60)
                .await
                .unwrap(),
            1
        );
    }
}

use std::time::Instant;

use tokio::sync::mpsc;
use tracing::{debug, error, info, warn};
use uuid::Uuid;

use crate::core::config::AppState;
use crate::features::processing::service::process_video_pipeline;
use crate::features::upload::jobs::{self, TransitionSpec, UploadJobStatus};

/// Spawns the background video processing worker and startup recovery task.
///
/// This function launches two independent tokio tasks:
/// 1. **Main worker**: Continuously receives video IDs from the channel and runs
///    the full processing pipeline (download, moderate, transcode, upload, update DB).
///    On failure, transitions the video **and** the upload job to 'failed' (with a
///    guard so an already rejected video is never overwritten), publishes the event
///    and purges the video row plus its stored files (job history survives).
/// 2. **Recovery task**: On startup, reconciles legacy `pending`/`processing` videos
///    without an `upload_jobs` row, repairs legacy local media URLs of `ready`
///    videos (see [`repair_local_media_urls`]), purges legacy `rejected`/`failed`
///    ghosts and re-queues all interrupted videos for processing.
///
/// # Arguments
/// * `state` - Shared application state (DB, R2 client, config, processing queue).
/// * `rx` - Receiver for incoming video IDs to process.
/// * `tx` - Sender used by the recovery task to re-queue videos.
pub fn start_processing_worker(
    state: AppState,
    mut rx: mpsc::Receiver<Uuid>,
    tx: mpsc::Sender<Uuid>,
) {
    let state_for_worker = state.clone();

    // 1. Main background processing loop
    tokio::spawn(async move {
        info!("Background video processing worker started");

        while let Some(video_id) = rx.recv().await {
            info!(video_id = %video_id, "Processing worker picked up video task");
            let started = Instant::now();

            match process_video_pipeline(&state_for_worker, video_id).await {
                Ok(()) => {
                    info!(
                        video_id = %video_id,
                        elapsed_ms = started.elapsed().as_millis() as u64,
                        "Video processing pipeline finished"
                    );
                }
                Err(err) => {
                    error!(
                        video_id = %video_id,
                        elapsed_ms = started.elapsed().as_millis() as u64,
                        error = %err,
                        "Video processing pipeline failed"
                    );

                    let error_message = err.to_string().chars().take(1000).collect::<String>();
                    let spec = TransitionSpec {
                        job_status: UploadJobStatus::Failed,
                        error_message: Some(error_message.clone()),
                        detail: Some(error_message),
                        // Never overwrite a terminal state written by the pipeline itself
                        // (e.g. `rejected` for flagged content or the portrait policy).
                        only_if_video_status: Some("processing"),
                    };

                    match jobs::transition_and_publish(&state_for_worker, video_id, spec).await {
                        Ok(Some(outcome)) => {
                            debug!(
                                job_id = %outcome.job_id,
                                "Marked video and upload job as failed"
                            );
                            // Terminal failure: remove the video row and all
                            // stored files; only the job/event history stays.
                            if let Err(purge_error) = crate::features::upload::cleanup::purge_video(
                                &state_for_worker,
                                video_id,
                            )
                            .await
                            {
                                error!(
                                    video_id = %video_id,
                                    error = %purge_error,
                                    "Failed to purge failed video; startup sweep will retry"
                                );
                            }
                        }
                        Ok(None) => debug!(
                            video_id = %video_id,
                            "Failure transition skipped; video is no longer in processing state"
                        ),
                        Err(update_error) => {
                            error!(
                                video_id = %video_id,
                                update_error = %update_error,
                                "Failed to persist video processing failure"
                            );
                        }
                    }
                }
            }
        }

        info!("Background video processing worker stopped");
    });

    // 2. Startup recovery loop: reconcile jobs, repair local media URLs and
    //    re-queue any pending/interrupted videos
    let recovery_state = state.clone();
    tokio::spawn(async move {
        // Short delay to let startup complete
        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;

        // 2a. Pull up job rows for legacy videos that predate the upload_jobs table.
        match jobs::reconcile_missing_jobs(&recovery_state.db).await {
            Ok(0) => debug!("No legacy videos required upload job reconciliation"),
            Ok(count) => {
                info!(count = %count, "Reconciled upload jobs for legacy videos on startup")
            }
            Err(err) => {
                warn!(error = %err, "Failed to reconcile upload jobs on startup");
            }
        }

        // 2b. Repair legacy media URLs of ready videos (local-fallback mode only).
        match repair_local_media_urls(&recovery_state).await {
            Ok(0) => debug!("No legacy local media URLs required repair"),
            Ok(count) => {
                info!(count = %count, "Repaired legacy local media URLs of ready videos on startup")
            }
            Err(err) => {
                warn!(error = %err, "Failed to repair legacy local media URLs on startup");
            }
        }

        // 2c. Purge legacy terminal-failure ghosts: rejected/failed videos from
        //     before the cleanup fix kept a row plus raw/HLS files. After this
        //     sweep only the upload_jobs/events history remains.
        match crate::features::upload::cleanup::purge_terminal_failures(&recovery_state).await {
            Ok(0) => debug!("No legacy terminal-failure videos required purging"),
            Ok(count) => {
                info!(count = %count, "Purged legacy rejected/failed videos on startup")
            }
            Err(err) => {
                warn!(error = %err, "Failed to purge legacy terminal-failure videos on startup");
            }
        }

        // 2d. Re-queue pending or interrupted videos.
        match sqlx::query!(
            r#"
            SELECT id FROM videos WHERE status = 'pending' OR status = 'processing'
            "#
        )
        .fetch_all(&recovery_state.db)
        .await
        {
            Ok(rows) => {
                let count = rows.len();
                if count > 0 {
                    info!(count = %count, "Recovering pending/interrupted videos from database");
                    for row in rows {
                        if let Ok(id) = Uuid::parse_str(&row.id) {
                            if let Err(e) = tx.send(id).await {
                                warn!(video_id = %id, error = %e, "Failed to re-queue video for recovery");
                            } else {
                                debug!(video_id = %id, "Re-queued video for recovery");
                            }
                        }
                    }
                }
            }
            Err(err) => {
                warn!(error = %err, "Failed to query recovery videos on startup");
            }
        }
    });
}

/// Repairs stored media URLs of `ready` videos for the local storage fallback.
///
/// Root cause fixed here (wave 2): older rows were written while
/// `R2Client::public_url()` ignored the storage mode and always prepended the
/// (Compose/Moto) `R2_PUBLIC_URL_PREFIX` — e.g.
/// `http://localhost:9200/swipe-videos/videos/<id>/playlist.m3u8`. The HLS
/// artifacts actually live under `storage/videos/<id>/` and are served through
/// the `/media/videos` mount, so the stored URLs never resolved and the player
/// spun forever.
///
/// This pass normalizes, **only in local mode** and only when the target file
/// exists on disk:
/// - `hls_playlist_url` → `{LOCAL_MEDIA_BASE_URL}/videos/{id}/playlist.m3u8`
/// - `thumbnail_url` → `{LOCAL_MEDIA_BASE_URL}/videos/{id}/thumbnail.jpg`
/// - `thumbnail_url` values that are raw object keys (no `http` scheme, e.g.
///   legacy custom thumbnails from `upload/service.rs`) → `public_url(key)`.
///
/// URLs already pointing at the active local base are left untouched (protects
/// custom thumbnails and keeps the repair idempotent). Returns the number of
/// updated rows; a second startup therefore reports `0`.
pub async fn repair_local_media_urls(state: &AppState) -> Result<u64, sqlx::Error> {
    if state.r2_client.is_remote() {
        debug!("Skipping local media URL repair; running in remote storage mode");
        return Ok(0);
    }

    let rows = sqlx::query!(
        r#"
        SELECT id AS "id!", hls_playlist_url, thumbnail_url
        FROM videos
        WHERE status = 'ready'
        "#
    )
    .fetch_all(&state.db)
    .await?;

    let base_with_slash = format!("{}/", state.r2_client.local_media_base_url());
    let now = chrono::Utc::now().timestamp();
    let mut repaired = 0u64;

    for row in rows {
        let playlist_key = format!("videos/{}/playlist.m3u8", row.id);
        let playlist_expected = state.r2_client.public_url(&playlist_key);
        let playlist_final = if row.hls_playlist_url.as_deref() != Some(playlist_expected.as_str())
            && local_media_file_exists(state, &playlist_key).await
        {
            Some(playlist_expected)
        } else {
            row.hls_playlist_url.clone()
        };

        let thumbnail_key = format!("videos/{}/thumbnail.jpg", row.id);
        let thumbnail_expected = state.r2_client.public_url(&thumbnail_key);
        let thumbnail_final = match row.thumbnail_url.as_deref() {
            // Nothing stored: fill it in when the generated thumbnail exists.
            None => {
                if local_media_file_exists(state, &thumbnail_key).await {
                    Some(thumbnail_expected)
                } else {
                    None
                }
            }
            // Raw object keys (legacy custom thumbnails) become URLs.
            Some(current) if !current.starts_with("http") => {
                Some(state.r2_client.public_url(current))
            }
            // Already on the active local base → leave as-is (custom paths too).
            Some(current) if current.starts_with(&base_with_slash) => Some(current.to_string()),
            // Legacy/foreign prefix (e.g. Moto at :9200) → canonical URL.
            Some(_) if local_media_file_exists(state, &thumbnail_key).await => {
                Some(thumbnail_expected)
            }
            Some(current) => Some(current.to_string()),
        };

        if playlist_final == row.hls_playlist_url && thumbnail_final == row.thumbnail_url {
            continue;
        }

        sqlx::query!(
            r#"
            UPDATE videos
            SET hls_playlist_url = ?, thumbnail_url = ?, updated_at = ?
            WHERE id = ?
            "#,
            playlist_final,
            thumbnail_final,
            now,
            row.id,
        )
        .execute(&state.db)
        .await?;

        debug!(
            video_id = %row.id,
            "Repaired local media URLs of ready video"
        );
        repaired += 1;
    }

    Ok(repaired)
}

/// Checks whether a storage key exists as a local file (missing = false).
async fn local_media_file_exists(state: &AppState, key: &str) -> bool {
    let path = state.r2_client.local_storage_root().join(key);
    match tokio::fs::try_exists(&path).await {
        Ok(exists) => exists,
        Err(err) => {
            debug!(path = %path.display(), error = %err, "Could not check local media file");
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::upload::test_support::{
        seed_user, seed_video, test_state, test_state_with_config,
    };
    use sqlx::SqlitePool;

    const LOCAL_BASE: &str = "http://localhost:8000/media";

    /// Writes the HLS artifacts of a processed video to the test storage dir.
    async fn write_artifacts(state: &AppState, video_id: &str, playlist: bool, thumbnail: bool) {
        let dir = state.config.storage_dir.join("videos").join(video_id);
        tokio::fs::create_dir_all(&dir).await.unwrap();
        if playlist {
            tokio::fs::write(dir.join("playlist.m3u8"), b"#EXTM3U")
                .await
                .unwrap();
        }
        if thumbnail {
            tokio::fs::write(dir.join("thumbnail.jpg"), b"jpeg")
                .await
                .unwrap();
        }
    }

    async fn set_urls(
        pool: &SqlitePool,
        video_id: &str,
        playlist: Option<&str>,
        thumbnail: Option<&str>,
    ) {
        sqlx::query!(
            r#"
            UPDATE videos SET hls_playlist_url = ?, thumbnail_url = ? WHERE id = ?
            "#,
            playlist,
            thumbnail,
            video_id,
        )
        .execute(pool)
        .await
        .unwrap();
    }

    async fn urls(pool: &SqlitePool, video_id: &str) -> (Option<String>, Option<String>) {
        let row = sqlx::query!(
            r#"
            SELECT hls_playlist_url, thumbnail_url FROM videos WHERE id = ?
            "#,
            video_id,
        )
        .fetch_one(pool)
        .await
        .unwrap();
        (row.hls_playlist_url, row.thumbnail_url)
    }

    /// Legacy Moto URLs are rewritten to the local canon when the files exist —
    /// and a second run changes nothing (idempotent).
    #[sqlx::test(migrations = "./migrations")]
    async fn test_repair_rewrites_legacy_moto_urls_idempotently(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        let pending = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "ready").await;
        seed_video(&pool, pending, user, "pending").await;

        let state = test_state(pool.clone()).await;
        write_artifacts(&state, &video.to_string(), true, true).await;
        set_urls(
            &pool,
            &video.to_string(),
            Some("http://localhost:9200/swipe-videos/videos/x/playlist.m3u8"),
            Some("http://localhost:9200/swipe-videos/videos/x/thumbnail.jpg"),
        )
        .await;
        // A non-ready video with a legacy URL must stay untouched.
        set_urls(
            &pool,
            &pending.to_string(),
            Some("http://localhost:9200/swipe-videos/videos/y/playlist.m3u8"),
            None,
        )
        .await;

        let repaired = repair_local_media_urls(&state).await.unwrap();
        assert_eq!(repaired, 1);

        let (playlist, thumbnail) = urls(&pool, &video.to_string()).await;
        assert_eq!(
            playlist.as_deref(),
            Some(format!("{LOCAL_BASE}/videos/{video}/playlist.m3u8").as_str())
        );
        assert_eq!(
            thumbnail.as_deref(),
            Some(format!("{LOCAL_BASE}/videos/{video}/thumbnail.jpg").as_str())
        );

        let (pending_playlist, _) = urls(&pool, &pending.to_string()).await;
        assert_eq!(
            pending_playlist.as_deref(),
            Some("http://localhost:9200/swipe-videos/videos/y/playlist.m3u8")
        );

        // Second startup: nothing left to repair.
        assert_eq!(repair_local_media_urls(&state).await.unwrap(), 0);
    }

    /// Without the matching files on disk the URLs are left alone.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_repair_skips_when_files_are_missing(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "ready").await;

        let state = test_state(pool.clone()).await;
        set_urls(
            &pool,
            &video.to_string(),
            Some("http://localhost:9200/swipe-videos/videos/x/playlist.m3u8"),
            Some("http://localhost:9200/swipe-videos/videos/x/thumbnail.jpg"),
        )
        .await;

        assert_eq!(repair_local_media_urls(&state).await.unwrap(), 0);
        let (playlist, thumbnail) = urls(&pool, &video.to_string()).await;
        assert_eq!(
            playlist.as_deref(),
            Some("http://localhost:9200/swipe-videos/videos/x/playlist.m3u8")
        );
        assert_eq!(
            thumbnail.as_deref(),
            Some("http://localhost:9200/swipe-videos/videos/x/thumbnail.jpg")
        );
    }

    /// Raw object keys (legacy custom thumbnails) become URLs; URLs already on
    /// the active local base are never rewritten.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_repair_converts_raw_thumbnail_keys(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "ready").await;

        let state = test_state(pool.clone()).await;
        write_artifacts(&state, &video.to_string(), true, true).await;
        set_urls(
            &pool,
            &video.to_string(),
            Some(&format!("{LOCAL_BASE}/videos/{video}/playlist.m3u8")),
            Some("videos/custom/thumb.jpg"),
        )
        .await;

        assert_eq!(repair_local_media_urls(&state).await.unwrap(), 1);
        let (_, thumbnail) = urls(&pool, &video.to_string()).await;
        assert_eq!(
            thumbnail.as_deref(),
            Some("http://localhost:8000/media/videos/custom/thumb.jpg")
        );

        // Idempotent: the converted URL already uses the active base.
        assert_eq!(repair_local_media_urls(&state).await.unwrap(), 0);
    }

    /// Remote storage mode must skip the repair entirely.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_repair_is_skipped_in_remote_mode(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "ready").await;

        let mut config = crate::features::upload::test_support::test_config();
        config.r2_endpoint_url = Some("https://account.r2.cloudflarestorage.com".to_string());
        config.r2_access_key_id = Some("key".to_string());
        config.r2_secret_access_key = Some("secret".to_string());
        let state = test_state_with_config(pool.clone(), config).await;
        assert!(state.r2_client.is_remote());

        write_artifacts(&state, &video.to_string(), true, true).await;
        set_urls(
            &pool,
            &video.to_string(),
            Some("http://localhost:9200/swipe-videos/videos/x/playlist.m3u8"),
            None,
        )
        .await;

        assert_eq!(repair_local_media_urls(&state).await.unwrap(), 0);
        let (playlist, _) = urls(&pool, &video.to_string()).await;
        assert_eq!(
            playlist.as_deref(),
            Some("http://localhost:9200/swipe-videos/videos/x/playlist.m3u8")
        );
    }
}

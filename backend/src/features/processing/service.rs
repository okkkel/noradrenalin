use std::time::Instant;

use tracing::{debug, info, warn};
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::ProcessingError;
#[cfg(feature = "moderation")]
use crate::features::processing::moderation::ModerationResult;
use crate::features::processing::transcoder::VideoTranscoder;
use crate::features::upload::jobs::{self, TransitionSpec, UploadJobStatus};
#[cfg(feature = "moderation")]
use std::sync::Arc;

/// Applies the `rejected` transition (videos + upload_jobs + event, one
/// transaction), publishes it and then purges the video completely: the
/// `videos` row, all cascading dependent rows and every stored file (raw
/// upload, any partial HLS artifacts) are deleted. The `upload_jobs` row with
/// its error message and event history survives (no video FK cascade), so the
/// uploader keeps a readable rejection reason. Purge failures are logged but
/// do not change the rejection outcome; the startup sweep retries them.
// Only the moderation path (and its tests) reject videos today.
#[cfg_attr(not(feature = "moderation"), allow(dead_code))]
async fn reject_video(
    state: &AppState,
    video_id: Uuid,
    reason: &str,
) -> Result<(), ProcessingError> {
    let spec = TransitionSpec {
        job_status: UploadJobStatus::Rejected,
        error_message: Some(reason.to_string()),
        detail: Some(reason.to_string()),
        only_if_video_status: None,
    };
    jobs::transition_and_publish(state, video_id, spec).await?;

    let step_started = Instant::now();
    match crate::features::upload::cleanup::purge_video(state, video_id).await {
        Ok(report) => debug!(
            step = "purge_rejected",
            elapsed_ms = step_started.elapsed().as_millis() as u64,
            files_deleted = report.files_deleted,
            "Processing service: purged rejected video (row + files)"
        ),
        Err(err) => warn!(
            step = "purge_rejected",
            elapsed_ms = step_started.elapsed().as_millis() as u64,
            video_id = %video_id,
            error = %err,
            "Processing service: failed to purge rejected video; startup sweep will retry"
        ),
    }

    Ok(())
}

/// Processes an uploaded video end-to-end:
/// 1. Download raw file from Cloudflare R2
/// 2. Probe metadata (ffprobe)
/// 3. Extract frames & evaluate safety with ONNX models (violence & NSFW)
/// 4. If flagged: mark rejected, purge row + files, and exit
/// 5. If safe: transcode to 720p HLS fMP4 (.m4s), generate thumbnail
/// 6. Upload all segments and playlist to R2
/// 7. Delete original raw video from R2
/// 8. Update database record to 'ready' with stream URLs
///
/// Every status transition writes `videos`, `upload_jobs` and `upload_job_events`
/// in one transaction and is published on `AppState.job_events` (SSE fan-out).
/// Terminal failures never leave a `videos` row or stored files behind (see
/// [`crate::features::upload::cleanup`]); only the job/event history survives
/// so the uploader keeps the failure reason.
/// Each step logs its duration for pipeline observability (Q1-3).
#[tracing::instrument(skip(state), fields(video_id = %video_id))]
pub async fn process_video_pipeline(
    state: &AppState,
    video_id: Uuid,
) -> Result<(), ProcessingError> {
    let pipeline_started = Instant::now();
    info!("Processing service: Starting video processing pipeline");

    // 1. Fetch current video record from database
    let video_row = sqlx::query!(
        r#"
        SELECT id, creator_id, raw_file_key, status
        FROM videos
        WHERE id = ?
        "#,
        video_id.to_string()
    )
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| ProcessingError::NotFound(format!("Video with ID '{video_id}' not found")))?;

    let raw_file_key = video_row.raw_file_key;
    debug!(raw_file_key = %raw_file_key, "Processing service: Found video record");

    // 2. Transition status to 'processing' (videos + upload_jobs + event, one transaction)
    if let Some(outcome) = jobs::transition_and_publish(
        state,
        video_id,
        TransitionSpec::new(UploadJobStatus::Processing),
    )
    .await?
    {
        debug!(job_id = %outcome.job_id, "Transitioned video to processing status");
    }

    // 3. Set up working directory
    let temp_dir = tempfile::tempdir()?;
    let work_path = temp_dir.path();
    let raw_download_path = work_path.join("raw_input.mp4");
    #[cfg(feature = "moderation")]
    let frames_dir = work_path.join("frames");
    let hls_output_dir = work_path.join("hls");

    debug!(work_dir = %work_path.display(), "Processing service: Created temporary working directory");

    // Step 1: Download raw video from Cloudflare R2 / S3
    info!("Step 1: Downloading raw video from R2/S3...");
    let step_started = Instant::now();
    state
        .r2_client
        .download_file(&raw_file_key, &raw_download_path)
        .await?;

    debug!(
        step = "download",
        elapsed_ms = step_started.elapsed().as_millis() as u64,
        "Processing service: Step completed"
    );

    // Step 2: Probe metadata (ffprobe)
    let probe = VideoTranscoder::probe_video(&raw_download_path).await?;
    info!(
        step = "probe",
        duration_seconds = probe.duration_seconds,
        width = probe.width,
        height = probe.height,
        "Processing service: ffprobe result"
    );

    // Step 3 & 4: Frame extraction & AI Moderation (Violence & NSFW)
    #[cfg(feature = "moderation")]
    {
        info!("Step 3 & 4: Extracting frames and running AI moderation...");
        let step_started = Instant::now();
        let sample_frames =
            VideoTranscoder::extract_sample_frames(&raw_download_path, &frames_dir, 5).await?;
        let frame_count = sample_frames.len();

        let mod_result = if let Some(moderator) = state.video_moderator.as_ref() {
            let moderator = Arc::clone(moderator);
            tokio::task::spawn_blocking(move || moderator.evaluate_frames(&sample_frames))
                .await
                .map_err(|err| {
                    ProcessingError::ModerationError(format!("Video moderation task failed: {err}"))
                })??
        } else if state.config.moderation_allow_fallback {
            tracing::warn!(
                video_id = %video_id,
                "Video moderation skipped because no moderator is configured"
            );
            ModerationResult {
                is_safe: true,
                violence_score: 0.0,
                nsfw_score: 0.0,
                reason: None,
            }
        } else {
            return Err(ProcessingError::ModerationUnavailable(
                "video moderation models are not configured".to_string(),
            ));
        };

        debug!(
            step = "moderate",
            elapsed_ms = step_started.elapsed().as_millis() as u64,
            frame_count,
            violence_score = %mod_result.violence_score,
            nsfw_score = %mod_result.nsfw_score,
            is_safe = %mod_result.is_safe,
            "Processing service: AI moderation completed"
        );

        if !mod_result.is_safe {
            let reason = mod_result
                .reason
                .unwrap_or_else(|| "Content flagged".to_string());
            warn!(
                video_id = %video_id,
                violence_score = %mod_result.violence_score,
                nsfw_score = %mod_result.nsfw_score,
                reason = %reason,
                "Video violated safety guidelines; rejecting and deleting raw file"
            );

            reject_video(state, video_id, &reason).await?;

            return Err(ProcessingError::ContentFlagged {
                reason,
                violence_score: mod_result.violence_score,
                nsfw_score: mod_result.nsfw_score,
            });
        }
    }

    // Step 5: Transcode to 720p and generate fMP4 HLS (.m4s) segments
    info!("Step 5: Transcoding to 720p fMP4 HLS segments...");
    let step_started = Instant::now();
    let hls_artifacts =
        VideoTranscoder::transcode_to_hls_fmp4(&raw_download_path, &hls_output_dir).await?;

    debug!(
        step = "transcode",
        elapsed_ms = step_started.elapsed().as_millis() as u64,
        duration_seconds = %hls_artifacts.duration_seconds,
        segment_count = %hls_artifacts.media_segments.len(),
        has_thumbnail = %hls_artifacts.thumbnail_path.exists(),
        "Processing service: Transcoding completed"
    );

    // Step 6: Upload all generated assets to R2/S3
    info!("Step 6: Uploading HLS segments, playlist, and thumbnail to R2...");
    let step_started = Instant::now();
    let s3_prefix = format!("videos/{video_id}");

    // 6a. Upload init.mp4
    let init_key = format!("{s3_prefix}/init.mp4");
    state
        .r2_client
        .upload_file(&init_key, &hls_artifacts.init_segment_path, "video/mp4")
        .await?;
    debug!(key = %init_key, "Processing service: Uploaded init segment");

    // 6b. Upload media segments (.m4s)
    for seg_path in &hls_artifacts.media_segments {
        if let Some(file_name) = seg_path.file_name().and_then(|n| n.to_str()) {
            let seg_key = format!("{s3_prefix}/{file_name}");
            state
                .r2_client
                .upload_file(&seg_key, seg_path, "video/iso.segment")
                .await?;
        }
    }
    debug!(segment_count = %hls_artifacts.media_segments.len(), "Processing service: Uploaded media segments");

    // 6c. Upload playlist.m3u8
    let playlist_key = format!("{s3_prefix}/playlist.m3u8");
    state
        .r2_client
        .upload_file(
            &playlist_key,
            &hls_artifacts.playlist_path,
            "application/vnd.apple.mpegurl",
        )
        .await?;
    debug!(key = %playlist_key, "Processing service: Uploaded playlist");

    // 6d. Upload thumbnail.jpg
    let thumbnail_key = format!("{s3_prefix}/thumbnail.jpg");
    if hls_artifacts.thumbnail_path.exists() {
        state
            .r2_client
            .upload_file(&thumbnail_key, &hls_artifacts.thumbnail_path, "image/jpeg")
            .await?;
        debug!(key = %thumbnail_key, "Processing service: Uploaded thumbnail");
    }

    debug!(
        step = "upload_hls",
        elapsed_ms = step_started.elapsed().as_millis() as u64,
        "Processing service: Step completed"
    );

    // Step 6e: Replace the raw-upload size with the real artifact size in the
    // storage-quota accounting. The raw file is deleted in the next step, so
    // keeping its declared size would overstate the bucket footprint; failed
    // purges would never release quota at all.
    let stored_bytes = hls_artifacts.total_bytes();
    match crate::features::upload::session_repository::update_tracked_size(
        &state.db,
        &raw_file_key,
        stored_bytes as i64,
    )
    .await
    {
        Ok(updated) if updated > 0 => debug!(
            raw_file_key = %raw_file_key,
            stored_bytes,
            "Processing service: Updated tracked storage size to HLS artifact size"
        ),
        Ok(_) => debug!(
            raw_file_key = %raw_file_key,
            stored_bytes,
            "Processing service: No tracked upload session to update"
        ),
        Err(err) => warn!(
            raw_file_key = %raw_file_key,
            error = %err,
            "Processing service: Failed to update tracked storage size (quota stays conservative)"
        ),
    }

    // Step 7: Delete old original raw video from R2
    info!(raw_file_key = %raw_file_key, "Step 7: Deleting original raw video from R2...");
    let step_started = Instant::now();
    match state.r2_client.delete_file(&raw_file_key).await {
        Ok(()) => debug!(
            step = "delete_raw",
            elapsed_ms = step_started.elapsed().as_millis() as u64,
            raw_file_key = %raw_file_key,
            "Processing service: Deleted original raw video"
        ),
        Err(err) => warn!(
            step = "delete_raw",
            elapsed_ms = step_started.elapsed().as_millis() as u64,
            raw_file_key = %raw_file_key,
            error = %err,
            "Failed to delete original raw video key"
        ),
    }

    // Step 8: Update database record to 'ready' (videos + upload_jobs + event, one transaction)
    info!("Step 8: Updating database record to ready status...");
    let playlist_public_url = state.r2_client.public_url(&playlist_key);
    let thumbnail_public_url = state.r2_client.public_url(&thumbnail_key);

    let ready_outcome = jobs::apply_ready_transition(
        &state.db,
        video_id,
        &playlist_public_url,
        Some(&thumbnail_public_url),
        hls_artifacts.duration_seconds,
    )
    .await?;

    if let Some(outcome) = &ready_outcome {
        jobs::publish(state, outcome);
    }

    info!(
        video_id = %video_id,
        playlist = %playlist_public_url,
        thumbnail = %thumbnail_public_url,
        duration = %hls_artifacts.duration_seconds,
        total_elapsed_ms = pipeline_started.elapsed().as_millis() as u64,
        "Video processing pipeline completed successfully"
    );

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::upload::test_support::{
        seed_user, seed_video, test_state, test_state_with_config,
    };
    use sqlx::SqlitePool;

    /// Regression for the removed portrait-only policy: a 1280×720 landscape
    /// upload passes the full pipeline (probe → frames → fallback moderation →
    /// HLS) and ends `ready`.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_landscape_video_passes_the_pipeline_and_reaches_ready(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "processing").await;

        let mut config = crate::features::upload::test_support::test_config();
        // No ONNX models in tests: enable the documented development fallback.
        config.moderation_allow_fallback = true;
        let state = test_state_with_config(pool.clone(), config).await;

        // Put the fixture where the pipeline downloads its raw key from.
        let raw_key = format!("uploads/{user}/{video}.mp4");
        sqlx::query!(
            r#"UPDATE videos SET raw_file_key = ? WHERE id = ?"#,
            raw_key,
            video.to_string(),
        )
        .execute(&pool)
        .await
        .unwrap();
        let raw_path = state.config.storage_dir.join(&raw_key);
        tokio::fs::create_dir_all(raw_path.parent().unwrap())
            .await
            .unwrap();
        let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/landscape_1280x720.mp4");
        tokio::fs::copy(&fixture, &raw_path).await.unwrap();

        // Precondition: the fixture really is landscape (regression guard).
        let probe = VideoTranscoder::probe_video(&raw_path).await.unwrap();
        assert!(
            probe.width > probe.height,
            "fixture must be landscape, got {}x{}",
            probe.width,
            probe.height
        );

        process_video_pipeline(&state, video)
            .await
            .expect("landscape videos must be processed");

        let row = sqlx::query!(
            r#"SELECT status, hls_playlist_url, thumbnail_url FROM videos WHERE id = ?"#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(row.status, "ready");
        assert!(row.hls_playlist_url.is_some(), "ready needs a playlist URL");
        assert!(row.thumbnail_url.is_some(), "ready needs a thumbnail URL");

        // HLS artifacts landed in local storage, the raw upload is gone.
        assert!(
            state
                .config
                .storage_dir
                .join("videos")
                .join(video.to_string())
                .join("playlist.m3u8")
                .exists(),
            "HLS playlist must be stored locally"
        );
        assert!(
            !raw_path.exists(),
            "raw upload must be deleted after processing"
        );
    }

    /// A rejection purges the video row and every stored file, but keeps the
    /// upload job (status + reason) for the uploader's status view.
    #[sqlx::test(migrations = "./migrations")]
    async fn test_reject_video_purges_row_and_files_but_keeps_job_reason(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "processing").await;
        let state = test_state(pool.clone()).await;

        // Raw upload + a partially written HLS directory (worst case). The
        // purge must use the persisted key, so store the realistic path in the
        // row instead of relying on the fixture convention.
        let raw_key = format!("uploads/{user}/{video}.mp4");
        sqlx::query!(
            r#"UPDATE videos SET raw_file_key = ? WHERE id = ?"#,
            raw_key,
            video.to_string(),
        )
        .execute(&pool)
        .await
        .unwrap();
        let raw_path = state.config.storage_dir.join(&raw_key);
        tokio::fs::create_dir_all(raw_path.parent().unwrap())
            .await
            .unwrap();
        tokio::fs::write(&raw_path, b"raw").await.unwrap();
        let hls_dir = state
            .config
            .storage_dir
            .join("videos")
            .join(video.to_string());
        tokio::fs::create_dir_all(&hls_dir).await.unwrap();
        tokio::fs::write(hls_dir.join("playlist.m3u8"), b"#EXTM3U")
            .await
            .unwrap();

        reject_video(&state, video, "Content flagged by moderation")
            .await
            .expect("rejection applies");

        let video_rows: i64 = sqlx::query_scalar!(
            r#"SELECT COUNT(*) AS "count!" FROM videos WHERE id = ?"#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(video_rows, 0, "rejected videos must not leave a row");

        let job = sqlx::query!(
            r#"SELECT status, error_message FROM upload_jobs WHERE video_id = ?"#,
            video.to_string(),
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(job.status, "rejected");
        assert_eq!(
            job.error_message.as_deref(),
            Some("Content flagged by moderation"),
            "the rejection reason must survive for the status endpoint"
        );

        assert!(!raw_path.exists(), "raw upload must be deleted");
        assert!(
            !state
                .config
                .storage_dir
                .join("videos")
                .join(video.to_string())
                .exists(),
            "HLS artifacts must be deleted"
        );

        // Feed visibility: a purged video can never surface anywhere.
        let feed_rows: i64 = sqlx::query_scalar!(
            r#"SELECT COUNT(*) AS "count!" FROM videos WHERE status = 'rejected'"#,
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(feed_rows, 0);
    }
}

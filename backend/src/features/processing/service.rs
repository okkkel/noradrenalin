use tracing::{debug, error, info, warn};
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::ProcessingError;
use crate::features::processing::moderation::ContentModerator;
use crate::features::processing::transcoder::VideoTranscoder;

/// Processes an uploaded video end-to-end:
/// 1. Download raw file from Cloudflare R2
/// 2. Extract frames & evaluate safety with ONNX models (violence & NSFW)
/// 3. If flagged: mark rejected, delete raw file, and exit
/// 4. If safe: transcode to 720p HLS fMP4 (.m4s), generate thumbnail
/// 5. Upload all segments and playlist to R2
/// 6. Delete original raw video from R2
/// 7. Update database record to 'ready' with stream URLs
#[tracing::instrument(skip(state), fields(video_id = %video_id))]
pub async fn process_video_pipeline(
    state: &AppState,
    video_id: Uuid,
) -> Result<(), ProcessingError> {
    let now = chrono::Utc::now().timestamp();

    debug!("Processing service: Starting video processing pipeline");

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

    // 2. Transition status to 'processing'
    sqlx::query!(
        r#"
        UPDATE videos
        SET status = 'processing', updated_at = ?
        WHERE id = ?
        "#,
        now,
        video_id.to_string(),
    )
    .execute(&state.db)
    .await?;

    info!(raw_file_key = %raw_file_key, "Transitioned video to processing status");

    // 3. Set up working directory
    let temp_dir = tempfile::tempdir()?;
    let work_path = temp_dir.path();
    let raw_download_path = work_path.join("raw_input.mp4");
    let frames_dir = work_path.join("frames");
    let hls_output_dir = work_path.join("hls");

    debug!(work_dir = %work_path.display(), "Processing service: Created temporary working directory");

    // Step 1: Download raw video from Cloudflare R2 / S3
    info!("Step 1: Downloading raw video from R2/S3...");
    state
        .r2_client
        .download_file(&raw_file_key, &raw_download_path)
        .await?;

    debug!(download_path = %raw_download_path.display(), "Processing service: Raw video downloaded");

    // Step 2 & 3: Frame extraction & AI Moderation (Violence & NSFW)
    info!("Step 2 & 3: Extracting frames and running AI moderation...");
    let sample_frames =
        VideoTranscoder::extract_sample_frames(&raw_download_path, &frames_dir, 5).await?;

    debug!(frame_count = sample_frames.len(), "Processing service: Frames extracted");

    let moderator = ContentModerator::new(&state.config)?;
    let mod_result = moderator.evaluate_frames(&sample_frames)?;

    debug!(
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

        // Update database status to 'rejected'
        let reject_time = chrono::Utc::now().timestamp();
        sqlx::query!(
            r#"
            UPDATE videos
            SET status = 'rejected', updated_at = ?
            WHERE id = ?
            "#,
            reject_time,
            video_id.to_string(),
        )
        .execute(&state.db)
        .await?;

        // Delete raw video from R2 storage
        let _ = state.r2_client.delete_file(&raw_file_key).await;

        return Err(ProcessingError::ContentFlagged {
            reason,
            violence_score: mod_result.violence_score,
            nsfw_score: mod_result.nsfw_score,
        });
    }

    // Step 4: Transcode to 720p and generate fMP4 HLS (.m4s) segments
    info!("Step 4: Transcoding to 720p fMP4 HLS segments...");
    let hls_artifacts =
        VideoTranscoder::transcode_to_hls_fmp4(&raw_download_path, &hls_output_dir).await?;

    debug!(
        duration_seconds = %hls_artifacts.duration_seconds,
        segment_count = %hls_artifacts.media_segments.len(),
        has_thumbnail = %hls_artifacts.thumbnail_path.exists(),
        "Processing service: Transcoding completed"
    );

    // Step 5: Upload all generated assets to R2/S3
    info!("Step 5: Uploading HLS segments, playlist, and thumbnail to R2...");
    let s3_prefix = format!("videos/{video_id}");

    // 5a. Upload init.mp4
    let init_key = format!("{s3_prefix}/init.mp4");
    state
        .r2_client
        .upload_file(&init_key, &hls_artifacts.init_segment_path, "video/mp4")
        .await?;
    debug!(key = %init_key, "Processing service: Uploaded init segment");

    // 5b. Upload media segments (.m4s)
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

    // 5c. Upload playlist.m3u8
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

    // 5d. Upload thumbnail.jpg
    let thumbnail_key = format!("{s3_prefix}/thumbnail.jpg");
    if hls_artifacts.thumbnail_path.exists() {
        state
            .r2_client
            .upload_file(&thumbnail_key, &hls_artifacts.thumbnail_path, "image/jpeg")
            .await?;
        debug!(key = %thumbnail_key, "Processing service: Uploaded thumbnail");
    }

    // Step 6: Delete old original raw video from R2
    info!(raw_file_key = %raw_file_key, "Step 6: Deleting original raw video from R2...");
    if let Err(err) = state.r2_client.delete_file(&raw_file_key).await {
        warn!(raw_file_key = %raw_file_key, error = %err, "Failed to delete original raw video key");
    } else {
        debug!(raw_file_key = %raw_file_key, "Processing service: Deleted original raw video");
    }

    // Step 7: Update database record to 'ready'
    info!("Step 7: Updating database record to ready status...");
    let playlist_public_url = state.r2_client.public_url(&playlist_key);
    let thumbnail_public_url = state.r2_client.public_url(&thumbnail_key);
    let finish_time = chrono::Utc::now().timestamp();

    sqlx::query(
        r#"
        UPDATE videos
        SET status = 'ready',
            hls_playlist_url = ?,
            thumbnail_url = ?,
            duration_seconds = ?,
            error_message = NULL,
            updated_at = ?
        WHERE id = ?
        "#,
    )
    .bind(&playlist_public_url)
    .bind(&thumbnail_public_url)
    .bind(hls_artifacts.duration_seconds)
    .bind(finish_time)
    .bind(video_id.to_string())
    .execute(&state.db)
    .await?;

    info!(
        video_id = %video_id,
        playlist = %playlist_public_url,
        thumbnail = %thumbnail_public_url,
        duration = %hls_artifacts.duration_seconds,
        "Video processing pipeline completed successfully"
    );

    Ok(())
}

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
///    guard so an already rejected video is never overwritten) and publishes the event.
/// 2. **Recovery task**: On startup, reconciles legacy `pending`/`processing` videos
///    without an `upload_jobs` row and re-queues all interrupted videos for processing.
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
                        Ok(Some(outcome)) => debug!(
                            job_id = %outcome.job_id,
                            "Marked video and upload job as failed"
                        ),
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

    // 2. Startup recovery loop: reconcile jobs and re-queue any pending/interrupted videos
    let recovery_db = state.db.clone();
    tokio::spawn(async move {
        // Short delay to let startup complete
        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;

        // 2a. Pull up job rows for legacy videos that predate the upload_jobs table.
        match jobs::reconcile_missing_jobs(&recovery_db).await {
            Ok(0) => debug!("No legacy videos required upload job reconciliation"),
            Ok(count) => {
                info!(count = %count, "Reconciled upload jobs for legacy videos on startup")
            }
            Err(err) => {
                warn!(error = %err, "Failed to reconcile upload jobs on startup");
            }
        }

        // 2b. Re-queue pending or interrupted videos.
        match sqlx::query!(
            r#"
            SELECT id FROM videos WHERE status = 'pending' OR status = 'processing'
            "#
        )
        .fetch_all(&recovery_db)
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

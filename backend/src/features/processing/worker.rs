use tokio::sync::mpsc;
use tracing::{debug, error, info, warn};
use uuid::Uuid;

use crate::core::config::AppState;
use crate::features::processing::service::process_video_pipeline;

/// Spawns the background video processing worker and startup recovery task.
///
/// This function launches two independent tokio tasks:
/// 1. **Main worker**: Continuously receives video IDs from the channel and runs
///    the full processing pipeline (download, moderate, transcode, upload, update DB).
///    On failure, updates the video status to 'failed' with error message.
/// 2. **Recovery task**: On startup, scans the database for videos stuck in 'pending'
///    or 'processing' state and re-queues them for processing.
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

            if let Err(err) = process_video_pipeline(&state_for_worker, video_id).await {
                error!(video_id = %video_id, error = %err, "Video processing pipeline failed");
                let error_message = err.to_string().chars().take(1000).collect::<String>();
                if let Err(update_error) = sqlx::query(
                    r#"
                    UPDATE videos
                    SET status = 'failed', error_message = ?, updated_at = ?
                    WHERE id = ? AND status = 'processing'
                    "#,
                )
                .bind(error_message)
                .bind(chrono::Utc::now().timestamp())
                .bind(video_id.to_string())
                .execute(&state_for_worker.db)
                .await
                {
                    error!(
                        video_id = %video_id,
                        update_error = %update_error,
                        "Failed to persist video processing failure"
                    );
                }
            }
        }

        info!("Background video processing worker stopped");
    });

    // 2. Startup recovery loop: re-queue any pending or interrupted videos
    let recovery_db = state.db.clone();
    tokio::spawn(async move {
        // Short delay to let startup complete
        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;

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

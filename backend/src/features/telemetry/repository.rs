use sqlx::{SqlitePool, Transaction};
use tracing::{debug, info, instrument, warn};
use uuid::Uuid;

use crate::features::telemetry::types::{TelemetryEvent, TelemetryEventType};

/// Persists a batch of telemetry events. Skips events whose video_id is unknown
/// (FK would fail) or whose user_id is missing. For `like` and `view` events
/// increments the denormalised counters on the `videos` row in the same transaction.
/// For `unlike` events, decrements the likes_count.
#[instrument(skip(pool, events), fields(event_count = events.len()))]
pub async fn insert_batch(
    pool: &SqlitePool,
    events: &[TelemetryEvent],
) -> Result<usize, sqlx::Error> {
    debug!("Telemetry repository: Processing telemetry batch");

    let mut accepted = 0usize;
    let mut skipped_missing_user = 0usize;
    let mut skipped_missing_video = 0usize;

    for event in events {
        // user_id is always filled in by the handler from the JWT.
        // If somehow it's still None, skip the event rather than using a fake ID.
        let Some(ref user_id) = event.user_id else {
            warn!(
                video_id = %event.video_id,
                event_type = %event.event_type,
                "Telemetry event missing user_id – skipping"
            );
            skipped_missing_user += 1;
            continue;
        };

        let id = Uuid::new_v4().to_string();
        let event_type = event.event_type.as_str();
        let watch_time_ms = event.watch_time_ms.unwrap_or(0);

        // Use a transaction to ensure telemetry event and counter updates are atomic.
        let mut tx: Transaction<'_, sqlx::Sqlite> = pool.begin().await?;

        let result: sqlx::sqlite::SqliteQueryResult = sqlx::query!(
            r#"
            INSERT INTO telemetry_events (id, user_id, video_id, event_type, watch_time_ms)
            SELECT ?, ?, ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM videos WHERE id = ?)
              AND EXISTS (SELECT 1 FROM users WHERE id = ?)
            "#,
            id,
            user_id,
            event.video_id,
            event_type,
            watch_time_ms,
            event.video_id,
            user_id
        )
        .execute(&mut *tx)
        .await?;

        if result.rows_affected() > 0 {
            // Increment/decrement denormalised counters for view, like, and unlike events in the same transaction.
            match event.event_type {
                TelemetryEventType::View => {
                    debug!(video_id = %event.video_id, "Telemetry repository: Incrementing views_count");
                    sqlx::query!(
                        "UPDATE videos SET views_count = views_count + 1 WHERE id = ?",
                        event.video_id
                    )
                    .execute(&mut *tx)
                    .await?;
                }
                TelemetryEventType::Like => {
                    debug!(video_id = %event.video_id, "Telemetry repository: Incrementing likes_count");
                    sqlx::query!(
                        "UPDATE videos SET likes_count = likes_count + 1 WHERE id = ?",
                        event.video_id
                    )
                    .execute(&mut *tx)
                    .await?;
                }
                TelemetryEventType::Unlike => {
                    debug!(video_id = %event.video_id, "Telemetry repository: Decrementing likes_count");
                    sqlx::query!(
                        "UPDATE videos SET likes_count = likes_count - 1 WHERE id = ? AND likes_count > 0",
                        event.video_id
                    )
                    .execute(&mut *tx)
                    .await?;
                }
                _ => {}
            }

            tx.commit().await?;
            accepted += 1;
        } else {
            // Video or user doesn't exist, rollback.
            debug!(video_id = %event.video_id, user_id = %user_id, "Telemetry repository: Video or user not found, skipping");
            skipped_missing_video += 1;
            tx.rollback().await?;
        }
    }

    info!(
        accepted = %accepted,
        skipped_missing_user = %skipped_missing_user,
        skipped_missing_video = %skipped_missing_video,
        "Telemetry repository: Batch processing complete"
    );

    Ok(accepted)
}

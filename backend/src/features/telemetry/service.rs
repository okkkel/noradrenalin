use sqlx::SqlitePool;

use crate::features::telemetry::repository;
use crate::features::telemetry::types::{TelemetryBatchRequest, TelemetryBatchResponse};

/// Accepts a telemetry batch and persists what it can. Errors are logged, not thrown to the client.
///
/// This is a fire-and-forget style endpoint - we never return an error to the client
/// to avoid impacting user experience. Failed events are simply logged.
///
/// # Arguments
/// * `pool` - Database connection pool.
/// * `request` - Batch of telemetry events from the client.
///
/// # Returns
/// `TelemetryBatchResponse` with the count of accepted events.
pub async fn ingest_batch(
    pool: &SqlitePool,
    request: TelemetryBatchRequest,
) -> TelemetryBatchResponse {
    let count = request.events.len();
    match repository::insert_batch(pool, &request.events).await {
        Ok(accepted) => {
            tracing::debug!("Telemetry batch: accepted {accepted}/{count}");
            TelemetryBatchResponse { accepted }
        }
        Err(err) => {
            tracing::warn!("Telemetry batch persist failed ({err}) – reporting accepted=0");
            TelemetryBatchResponse { accepted: 0 }
        }
    }
}

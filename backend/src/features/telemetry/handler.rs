use axum::{Extension, Json};

use std::sync::Arc;
use uuid::Uuid;

use crate::core::config::AppState;

use crate::core::error::AppError;
use crate::features::telemetry::service;
use crate::features::telemetry::types::{TelemetryBatchRequest, TelemetryBatchResponse};

#[utoipa::path(
    post,
    path = "/api/telemetry/batch",
    request_body = TelemetryBatchRequest,
    responses(
        (status = 200, description = "Telemetry batch accepted", body = TelemetryBatchResponse)
    ),
    tag = "telemetry"
)]
#[tracing::instrument(skip(state, payload), fields(user_id = %user_id, count = payload.events.len()))]
pub async fn batch(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(mut payload): Json<TelemetryBatchRequest>,
) -> Result<Json<TelemetryBatchResponse>, AppError> {
    // Always attribute events to the authenticated account.
    for event in &mut payload.events {
        event.user_id = Some(user_id.to_string());
    }

    let response = service::ingest_batch(&state.db, payload).await;
    Ok(Json(response))
}

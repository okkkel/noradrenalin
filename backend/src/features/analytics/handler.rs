use axum::{
    Extension, Json,
    http::{HeaderMap, StatusCode},
};
use std::sync::Arc;
use tracing::warn;
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::{AppError, AuthError};
use crate::features::analytics::service;
use crate::features::analytics::types::{StatsQuery, VisitRequest, VisitorStatsResponse};

/// Public beacon endpoint used by the SPA on route changes and heartbeats.
///
/// Always answers `204 No Content`, even for malformed/duplicate data: the
/// browser must never show an analytics error to the user.
#[utoipa::path(
    post,
    path = "/api/visits",
    request_body = VisitRequest,
    responses(
        (status = 204, description = "Visit recorded or ignored")
    ),
    tag = "analytics"
)]
#[tracing::instrument(skip(state, headers, payload), fields(path = %payload.path))]
pub async fn track(
    Extension(state): Extension<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<VisitRequest>,
) -> StatusCode {
    if let Err(error) = service::record(&state, &headers, payload).await {
        warn!(error = %error, "Visitor analytics: failed to record visit");
    }
    StatusCode::NO_CONTENT
}

/// Admin-only visitor dashboard (`GET /api/admin/visitors`).
#[utoipa::path(
    get,
    path = "/api/admin/visitors",
    params(
        ("days" = Option<u32>, Query, description = "Window in days (1–365, default 30)"),
        ("tzOffsetMinutes" = Option<i32>, Query, description = "Minutes east of UTC (Berlin = 60)")
    ),
    responses(
        (status = 200, description = "Visitor statistics", body = VisitorStatsResponse),
        (status = 403, description = "Admin role required")
    ),
    security(("bearer_auth" = [])),
    tag = "analytics"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id))]
pub async fn stats(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    axum::extract::Query(query): axum::extract::Query<StatsQuery>,
) -> Result<Json<VisitorStatsResponse>, AppError> {
    if !service::is_admin(&state.db, user_id).await? {
        return Err(AppError::Auth(AuthError::Forbidden));
    }

    let stats = service::stats(&state, query).await?;
    Ok(Json(stats))
}

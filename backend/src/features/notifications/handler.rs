//! HTTP handlers of the notifications feature.

use axum::{
    Extension, Json,
    extract::{Path, Query},
    http::StatusCode,
};
use std::sync::Arc;
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::AppError;
use crate::features::notifications::service;
use crate::features::notifications::types::{
    ListNotificationsQuery, NotificationListResponse, UnreadCountResponse,
};

/// `GET /api/notifications` — current user's notification inbox.
#[utoipa::path(
    get,
    path = "/api/notifications",
    params(ListNotificationsQuery),
    responses(
        (status = 200, description = "Notification page", body = NotificationListResponse),
        (status = 400, description = "Invalid cursor"),
        (status = 401, description = "Missing or invalid authentication")
    ),
    security(("bearer_auth" = [])),
    tag = "notifications"
)]
#[tracing::instrument(skip(state))]
pub async fn list(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Query(query): Query<ListNotificationsQuery>,
) -> Result<Json<NotificationListResponse>, AppError> {
    Ok(Json(
        service::list_notifications(&state, user_id, query).await?,
    ))
}

/// `GET /api/notifications/unread-count` — unread badge count.
#[utoipa::path(
    get,
    path = "/api/notifications/unread-count",
    responses(
        (status = 200, description = "Unread notification count", body = UnreadCountResponse),
        (status = 401, description = "Missing or invalid authentication")
    ),
    security(("bearer_auth" = [])),
    tag = "notifications"
)]
#[tracing::instrument(skip(state))]
pub async fn unread_count(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
) -> Result<Json<UnreadCountResponse>, AppError> {
    Ok(Json(service::unread_count(&state, user_id).await?))
}

/// `POST /api/notifications/{id}/read` — mark one own notification read.
#[utoipa::path(
    post,
    path = "/api/notifications/{id}/read",
    params(("id" = String, Path, description = "Notification ID")),
    responses(
        (status = 204, description = "Marked read (idempotent)"),
        (status = 401, description = "Missing or invalid authentication")
    ),
    security(("bearer_auth" = [])),
    tag = "notifications"
)]
#[tracing::instrument(skip(state), fields(notification_id = %id))]
pub async fn mark_read(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    service::mark_read(&state, user_id, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /api/notifications/read-all` — mark every own notification read.
#[utoipa::path(
    post,
    path = "/api/notifications/read-all",
    responses(
        (status = 204, description = "All notifications marked read (idempotent)"),
        (status = 401, description = "Missing or invalid authentication")
    ),
    security(("bearer_auth" = [])),
    tag = "notifications"
)]
#[tracing::instrument(skip(state))]
pub async fn mark_all_read(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
) -> Result<StatusCode, AppError> {
    service::mark_all_read(&state, user_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

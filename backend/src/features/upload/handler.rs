use super::service;
use super::types::{
    AbortUploadRequest, CompleteUploadRequest, InitiateUploadRequest, InitiateUploadResponse,
};
use crate::core::error::{AppError, UploadError};
use crate::core::types::Video;
use axum::{
    Extension, Json,
    body::Bytes,
    extract::Path,
    http::{HeaderMap, StatusCode, header::ETAG},
};
use uuid::Uuid;

use crate::core::config::AppState;

use std::sync::Arc;

#[utoipa::path(
    post,
    path = "/api/videos/upload/initiate",
    request_body = InitiateUploadRequest,
    responses(
        (status = 200, description = "Multipart upload session created", body = InitiateUploadResponse)
    ),
    tag = "upload"
)]
pub async fn initiate_upload(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(payload): Json<InitiateUploadRequest>,
) -> Result<Json<InitiateUploadResponse>, AppError> {
    let response = service::initiate_multipart_upload(&state, user_id, payload).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/videos/upload/complete",
    request_body = CompleteUploadRequest,
    responses(
        (status = 201, description = "Upload completed and video queued", body = Video)
    ),
    tag = "upload"
)]
pub async fn complete_upload(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(payload): Json<CompleteUploadRequest>,
) -> Result<(StatusCode, Json<Video>), AppError> {
    let video = service::complete_multipart_upload(&state, user_id, payload).await?;
    Ok((StatusCode::CREATED, Json(video)))
}

#[utoipa::path(
    post,
    path = "/api/videos/upload/abort",
    request_body = AbortUploadRequest,
    responses(
        (status = 204, description = "Upload aborted")
    ),
    tag = "upload"
)]
pub async fn abort_upload(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(payload): Json<AbortUploadRequest>,
) -> Result<StatusCode, AppError> {
    service::abort_multipart_upload(&state, user_id, &payload.session_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Local-mode part upload (JWT required). Returns ETag header for the client.
pub async fn upload_local_part(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path((session_id, part_number)): Path<(String, i32)>,
    body: Bytes,
) -> Result<(StatusCode, HeaderMap), AppError> {
    let etag =
        service::store_local_upload_part(&state, user_id, &session_id, part_number, &body).await?;

    let mut headers = HeaderMap::new();
    let etag_header = etag.parse().map_err(|err| {
        tracing::warn!(error = %err, "Storage returned a non-header-safe ETag");
        UploadError::Storage("invalid etag returned by storage".to_string())
    })?;
    headers.insert(ETAG, etag_header);
    Ok((StatusCode::OK, headers))
}

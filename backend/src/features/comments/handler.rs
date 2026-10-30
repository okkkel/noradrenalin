use axum::{
    Extension, Json,
    body::Bytes,
    extract::{Path, Query},
    http::StatusCode,
};
use uuid::Uuid;

use crate::core::config::AppState;

use std::sync::Arc;

use crate::core::error::AppError;
use crate::features::comments::error::CommentError;
use crate::features::comments::service;
use crate::features::comments::types::{
    CommentImagePresignRequest, CommentImagePresignResponse, CommentLikeResponse,
    CommentListResponse, CreateCommentRequest, CreateCommentResponse, ListCommentsQuery,
};

#[utoipa::path(
    get,
    path = "/api/videos/{id}/comments",
    params(
        ("id" = String, Path, description = "Video ID"),
        ListCommentsQuery
    ),
    responses(
        (status = 200, description = "Comment page loaded", body = CommentListResponse),
        (status = 400, description = "Invalid cursor or query"),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "comments"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn list(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
    Query(query): Query<ListCommentsQuery>,
) -> Result<Json<CommentListResponse>, AppError> {
    let response = service::list_comments(&state, user_id, &video_id, query).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/videos/{id}/comments",
    params(("id" = String, Path, description = "Video ID")),
    request_body = CreateCommentRequest,
    responses(
        (status = 200, description = "Comment created", body = CreateCommentResponse),
        (status = 400, description = "Invalid payload (empty body without image, bad image URL, bad parent)"),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "comments"
)]
#[tracing::instrument(skip(state, request), fields(user_id = %user_id, video_id = %video_id))]
pub async fn create(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
    Json(request): Json<CreateCommentRequest>,
) -> Result<Json<CreateCommentResponse>, CommentError> {
    let response = service::create_comment(&state, user_id, &video_id, request).await?;
    Ok(Json(response))
}

#[utoipa::path(
    delete,
    path = "/api/comments/{id}",
    params(("id" = String, Path, description = "Comment ID")),
    responses(
        (status = 204, description = "Comment soft-deleted (idempotent for the author)"),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 403, description = "Only the author may delete a comment"),
        (status = 404, description = "Comment not found")
    ),
    tag = "comments"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, comment_id = %comment_id))]
pub async fn delete_comment(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(comment_id): Path<String>,
) -> Result<StatusCode, AppError> {
    service::delete_comment(&state, user_id, &comment_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/comments/{id}/like",
    params(("id" = String, Path, description = "Comment ID")),
    responses(
        (status = 200, description = "Comment liked (idempotent)", body = CommentLikeResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Comment not found")
    ),
    tag = "comments"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, comment_id = %comment_id))]
pub async fn like(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(comment_id): Path<String>,
) -> Result<Json<CommentLikeResponse>, AppError> {
    let response = service::toggle_comment_like(&state, user_id, &comment_id, true).await?;
    Ok(Json(response))
}

#[utoipa::path(
    delete,
    path = "/api/comments/{id}/like",
    params(("id" = String, Path, description = "Comment ID")),
    responses(
        (status = 200, description = "Comment like removed (idempotent)", body = CommentLikeResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Comment not found")
    ),
    tag = "comments"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, comment_id = %comment_id))]
pub async fn unlike(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(comment_id): Path<String>,
) -> Result<Json<CommentLikeResponse>, AppError> {
    let response = service::toggle_comment_like(&state, user_id, &comment_id, false).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/comment-images/presign",
    request_body = CommentImagePresignRequest,
    responses(
        (status = 200, description = "Upload target issued (same contract as the avatar/banner presign)", body = CommentImagePresignResponse),
        (status = 400, description = "Unsupported content type"),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 413, description = "Image exceeds the 8 MB size limit")
    ),
    tag = "comments"
)]
#[tracing::instrument(skip(state, request), fields(user_id = %user_id))]
pub async fn presign_image(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(request): Json<CommentImagePresignRequest>,
) -> Result<Json<CommentImagePresignResponse>, AppError> {
    let response = service::presign_image(&state, user_id, request).await?;
    Ok(Json(response))
}

/// Local-mode image upload (JWT required, raw body).
///
/// Deliberately not part of the OpenAPI document (same convention as the
/// avatar/banner local PUTs): raw-body handlers are internal fallback
/// plumbing, not part of the public API surface. An image flagged by
/// moderation answers `422 {"error":"image_rejected"}` and is not stored.
#[tracing::instrument(skip(state, body), fields(user_id = %user_id, key = %object_key, bytes = body.len()))]
pub async fn upload_local_image(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(object_key): Path<String>,
    body: Bytes,
) -> Result<StatusCode, CommentError> {
    service::store_local_image(&state, user_id, &object_key, &body).await?;
    Ok(StatusCode::OK)
}

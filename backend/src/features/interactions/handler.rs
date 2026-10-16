use axum::{
    Extension, Json,
    extract::{Path, State},
};
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::AppError;
use crate::features::content::types::FeedVideo;
use crate::features::interactions::service;
use crate::features::interactions::types::{
    Reaction, ReactionResponse, SaveResponse, ShareResponse, VideoStatsResponse, ViewCountResponse,
};

#[utoipa::path(
    post,
    path = "/api/videos/{id}/like",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Like recorded (idempotent)", body = ReactionResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn like(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<ReactionResponse>, AppError> {
    let response =
        service::toggle_reaction(&state, user_id, &video_id, Reaction::Like, true).await?;
    Ok(Json(response))
}

#[utoipa::path(
    delete,
    path = "/api/videos/{id}/like",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Like removed (idempotent)", body = ReactionResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn unlike(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<ReactionResponse>, AppError> {
    let response =
        service::toggle_reaction(&state, user_id, &video_id, Reaction::Like, false).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/videos/{id}/dislike",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Dislike recorded (idempotent, clears a like)", body = ReactionResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn dislike(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<ReactionResponse>, AppError> {
    let response =
        service::toggle_reaction(&state, user_id, &video_id, Reaction::Dislike, true).await?;
    Ok(Json(response))
}

#[utoipa::path(
    delete,
    path = "/api/videos/{id}/dislike",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Dislike removed (idempotent)", body = ReactionResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn undislike(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<ReactionResponse>, AppError> {
    let response =
        service::toggle_reaction(&state, user_id, &video_id, Reaction::Dislike, false).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/videos/{id}/save",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Video saved (idempotent)", body = SaveResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn save(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<SaveResponse>, AppError> {
    let response = service::save_video(&state, user_id, &video_id, true).await?;
    Ok(Json(response))
}

#[utoipa::path(
    delete,
    path = "/api/videos/{id}/save",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Save removed (idempotent)", body = SaveResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn unsave(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<SaveResponse>, AppError> {
    let response = service::save_video(&state, user_id, &video_id, false).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/videos/{id}/share",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Share recorded, returns count and share URL", body = ShareResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn share(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<ShareResponse>, AppError> {
    let response = service::share_video(&state, user_id, &video_id).await?;
    Ok(Json(response))
}

#[utoipa::path(
    post,
    path = "/api/videos/{id}/view",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "View registered (de-duplicated per user/video/30min)", body = ViewCountResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn view(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<ViewCountResponse>, AppError> {
    let response = service::register_view(&state, user_id, &video_id).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/videos/{id}/stats",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Interaction snapshot for the current viewer", body = VideoStatsResponse),
        (status = 401, description = "Missing or invalid authentication"),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id, video_id = %video_id))]
pub async fn stats(
    State(state): State<AppState>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<VideoStatsResponse>, AppError> {
    let response = service::video_stats(&state, user_id, &video_id).await?;
    Ok(Json(response))
}

/// Public video metadata for deep links.
///
/// This handler is exposed through `interactions::public_router()` (no JWT) —
/// the orchestrator mounts it in the public part of `core/router.rs`
/// (`CONTRACTS.md`: `GET /api/videos/{id}` is public for share links).
#[utoipa::path(
    get,
    path = "/api/videos/{id}",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Video metadata for the detail/share page", body = FeedVideo),
        (status = 404, description = "Video not found")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state), fields(video_id = %video_id))]
pub async fn get_video(
    State(state): State<AppState>,
    Path(video_id): Path<String>,
) -> Result<Json<FeedVideo>, AppError> {
    let response = service::video_detail(&state, &video_id).await?;
    Ok(Json(response))
}

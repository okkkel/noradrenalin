use axum::{
    Extension, Json,
    extract::Path,
    http::{HeaderMap, header::AUTHORIZATION},
};
use uuid::Uuid;

use std::sync::Arc;

use crate::core::config::AppState;
use crate::core::error::AppError;
use crate::core::security;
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
    Extension(state): Extension<Arc<AppState>>,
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
    Extension(state): Extension<Arc<AppState>>,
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
    Extension(state): Extension<Arc<AppState>>,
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
    Extension(state): Extension<Arc<AppState>>,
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
    Extension(state): Extension<Arc<AppState>>,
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
    Extension(state): Extension<Arc<AppState>>,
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
    Extension(state): Extension<Arc<AppState>>,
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
    Extension(state): Extension<Arc<AppState>>,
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
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(video_id): Path<String>,
) -> Result<Json<VideoStatsResponse>, AppError> {
    let response = service::video_stats(&state, user_id, &video_id).await?;
    Ok(Json(response))
}

/// Best-effort viewer resolution for the public deep-link route.
///
/// `GET /api/videos/{id}` must stay callable without a token (share links), so
/// a missing, malformed, expired or stale credential is silently ignored and
/// the request proceeds anonymously — never a 401 on this public route.  A
/// valid token from an active, non-banned account is used to unlock
/// private-account content for the owner/approved followers.
async fn optional_viewer_id(state: &AppState, headers: &HeaderMap) -> Option<String> {
    let token = headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")?;

    let claims = match security::validate_access_token(token, &state.config) {
        Ok(claims) => claims,
        Err(error) => {
            tracing::debug!(error = %error, "Video detail: ignoring invalid viewer token");
            return None;
        }
    };
    let user_id = Uuid::parse_str(&claims.sub).ok()?;

    if service::resolve_active_viewer(state, &user_id.to_string()).await {
        Some(user_id.to_string())
    } else {
        None
    }
}

/// Public video metadata for deep links.
///
/// This handler is exposed through `interactions::public_router()` (no JWT) —
/// the orchestrator mounts it in the public part of `core/router.rs`
/// (`CONTRACTS.md`: `GET /api/videos/{id}` is public for share links).
///
/// Top-5 private accounts: the handler resolves an optional viewer from the
/// `Authorization` header; without one, private-account videos resolve to 404.
#[utoipa::path(
    get,
    path = "/api/videos/{id}",
    params(("id" = String, Path, description = "Video ID")),
    responses(
        (status = 200, description = "Video metadata for the detail/share page", body = FeedVideo),
        (status = 404, description = "Video not found or not visible to the viewer")
    ),
    tag = "interactions"
)]
#[tracing::instrument(skip(state, headers), fields(video_id = %video_id))]
pub async fn get_video(
    Extension(state): Extension<Arc<AppState>>,
    headers: HeaderMap,
    Path(video_id): Path<String>,
) -> Result<Json<FeedVideo>, AppError> {
    let viewer_id = optional_viewer_id(&state, &headers).await;
    let response = service::video_detail(&state, &video_id, viewer_id.as_deref()).await?;
    Ok(Json(response))
}

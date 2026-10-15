use axum::{
    Json,
    extract::{Path, State},
};
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::AppError;
use crate::features::users::service;
use crate::features::users::types::{UserProfile, UserVideosResponse};

#[utoipa::path(
    get,
    path = "/api/users/me",
    responses(
        (status = 200, description = "Current user profile retrieved successfully", body = UserProfile),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "User not found")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state))]
pub async fn me(
    State(state): State<AppState>,
    axum::Extension(user_id): axum::Extension<Uuid>,
) -> Result<Json<UserProfile>, AppError> {
    let profile = service::get_my_profile(&state.db, &user_id.to_string())
        .await?
        .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;
    Ok(Json(profile))
}

#[utoipa::path(
    get,
    path = "/api/users/{id}",
    params(
        ("id" = String, Path, description = "User ID")
    ),
    responses(
        (status = 200, description = "User profile retrieved successfully", body = UserProfile),
        (status = 404, description = "User not found")
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state))]
pub async fn get_user(
    State(state): State<AppState>,
    axum::Extension(viewer_id): axum::Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<Json<UserProfile>, AppError> {
    let viewer_id = viewer_id.to_string();
    let profile = service::get_user_profile(&state.db, &id, Some(&viewer_id))
        .await?
        .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;
    Ok(Json(profile))
}

#[utoipa::path(
    get,
    path = "/api/users/me/videos",
    responses(
        (status = 200, description = "User's videos retrieved successfully", body = UserVideosResponse),
        (status = 401, description = "Unauthorized")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state))]
pub async fn my_videos(
    State(state): State<AppState>,
    axum::Extension(user_id): axum::Extension<Uuid>,
) -> Result<Json<UserVideosResponse>, AppError> {
    let response = service::get_user_videos(
        &state.db,
        &user_id.to_string(),
        true,
        state.config.public_app_url.as_deref(),
    )
    .await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/users/{id}/videos",
    params(
        ("id" = String, Path, description = "User ID")
    ),
    responses(
        (status = 200, description = "User's public videos retrieved successfully", body = UserVideosResponse),
        (status = 404, description = "User not found")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state))]
pub async fn user_videos(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<UserVideosResponse>, AppError> {
    let response = service::get_user_videos(
        &state.db,
        &id,
        false,
        state.config.public_app_url.as_deref(),
    )
    .await?;
    Ok(Json(response))
}
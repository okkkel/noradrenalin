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
use crate::features::users::error::UsersError;
use crate::features::users::service;
use crate::features::users::types::{
    AvatarPresignRequest, AvatarPresignResponse, BannerPresignRequest, BannerPresignResponse,
    ChangePasswordRequest, DeleteAccountRequest, PublicKeyResponse, PutPublicKeyRequest,
    UpdateProfileRequest, UpdateSettingsRequest, UserProfile, UserSettingsDto, UserVideosResponse,
    VideoListQuery, VideoListResponse,
};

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
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
) -> Result<Json<UserProfile>, AppError> {
    let mut profile = service::get_my_profile(&state.db, &user_id.to_string())
        .await?
        .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;
    // `is_admin` is owner-only; the shared profile projection deliberately
    // leaves it `false` for public profiles.
    profile.is_admin = crate::features::analytics::service::is_admin(&state.db, user_id).await?;
    Ok(Json(profile))
}

/// Partial profile update (`PATCH /api/users/me`).
///
/// Omitted fields stay unchanged, `null` clears `bio`/`avatarUrl`/`bannerUrl`.
/// Returns the fresh profile so the client can reconcile its optimistic state.
#[utoipa::path(
    patch,
    path = "/api/users/me",
    request_body = UpdateProfileRequest,
    responses(
        (status = 200, description = "Profile updated, fresh profile returned", body = UserProfile),
        (status = 400, description = "Malformed request body"),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "User not found"),
        (status = 409, description = "Username already taken"),
        (status = 422, description = "Field validation failed")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state, request), fields(user_id = %user_id))]
pub async fn update_profile(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(request): Json<UpdateProfileRequest>,
) -> Result<Json<UserProfile>, UsersError> {
    let profile = service::update_profile(&state, user_id, request).await?;
    Ok(Json(profile))
}

/// Soft-deletes the authenticated account (`DELETE /api/users/me`).
///
/// The body is optional: password-based accounts must confirm with
/// `{ "password": "…" }`, Google-only accounts send no body. Always answers
/// 204 on success; refresh tokens are revoked by the service.
#[utoipa::path(
    delete,
    path = "/api/users/me",
    request_body = DeleteAccountRequest,
    responses(
        (status = 204, description = "Account soft-deleted"),
        (status = 400, description = "Password missing or incorrect"),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "User not found")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state, body), fields(user_id = %user_id))]
pub async fn delete_me(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    body: Bytes,
) -> Result<StatusCode, UsersError> {
    let request = parse_optional_delete_body(&body)?;
    service::delete_account(&state, user_id, request.password).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Parses the optional delete body: empty → defaults, malformed JSON → 400.
fn parse_optional_delete_body(body: &[u8]) -> Result<DeleteAccountRequest, UsersError> {
    if body.iter().all(u8::is_ascii_whitespace) {
        return Ok(DeleteAccountRequest::default());
    }

    serde_json::from_slice(body)
        .map_err(|_| UsersError::Api(AppError::BadRequest("Invalid request body".to_string())))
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
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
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
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
) -> Result<Json<UserVideosResponse>, UsersError> {
    let user_id = user_id.to_string();
    let response = service::get_user_videos(
        &state.db,
        &user_id,
        Some(&user_id),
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
        (status = 200, description = "User's public videos (empty + canViewContent=false for locked private accounts)", body = UserVideosResponse),
        (status = 404, description = "User not found")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state))]
pub async fn user_videos(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Path(id): Path<String>,
) -> Result<Json<UserVideosResponse>, UsersError> {
    let response = service::get_user_videos(
        &state.db,
        &id,
        Some(&viewer_id.to_string()),
        state.config.public_app_url.as_deref(),
    )
    .await?;
    Ok(Json(response))
}

/// Loads the authenticated user's settings (`GET /api/users/me/settings`).
///
/// The row is lazily created on first access, so the endpoint always answers
/// with concrete defaults instead of a 404.
#[utoipa::path(
    get,
    path = "/api/users/me/settings",
    responses(
        (status = 200, description = "Settings retrieved (defaults created on first access)", body = UserSettingsDto),
        (status = 401, description = "Unauthorized")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state))]
pub async fn get_settings(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
) -> Result<Json<UserSettingsDto>, UsersError> {
    let settings = service::get_settings(&state, user_id).await?;
    Ok(Json(settings))
}

/// Partial settings update (`PUT /api/users/me/settings`), returns the full row.
#[utoipa::path(
    put,
    path = "/api/users/me/settings",
    request_body = UpdateSettingsRequest,
    responses(
        (status = 200, description = "Settings updated, full settings returned", body = UserSettingsDto),
        (status = 401, description = "Unauthorized"),
        (status = 422, description = "Field validation failed")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state, request), fields(user_id = %user_id))]
pub async fn update_settings(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(request): Json<UpdateSettingsRequest>,
) -> Result<Json<UserSettingsDto>, UsersError> {
    let settings = service::update_settings(&state, user_id, request).await?;
    Ok(Json(settings))
}

/// One page of the viewer's saved videos (`GET /api/users/me/saved`).
#[utoipa::path(
    get,
    path = "/api/users/me/saved",
    params(VideoListQuery),
    responses(
        (status = 200, description = "Saved videos (newest first, keyset pagination)", body = VideoListResponse),
        (status = 401, description = "Unauthorized")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id))]
pub async fn saved_videos(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Query(query): Query<VideoListQuery>,
) -> Result<Json<VideoListResponse>, UsersError> {
    let response = service::get_saved_videos(&state, user_id, query).await?;
    Ok(Json(response))
}

/// One page of the viewer's liked videos (`GET /api/users/me/liked`).
#[utoipa::path(
    get,
    path = "/api/users/me/liked",
    params(VideoListQuery),
    responses(
        (status = 200, description = "Liked videos (newest first, keyset pagination)", body = VideoListResponse),
        (status = 401, description = "Unauthorized")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state), fields(user_id = %user_id))]
pub async fn liked_videos(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Query(query): Query<VideoListQuery>,
) -> Result<Json<VideoListResponse>, UsersError> {
    let response = service::get_liked_videos(&state, user_id, query).await?;
    Ok(Json(response))
}

/// Issues the avatar upload target (`POST /api/users/me/avatar/presign`).
///
/// The client PUTs the file to `uploadUrl` (presigned S3 URL in remote mode,
/// local backend route otherwise) and then persists `publicUrl` through
/// `PATCH /api/users/me`.
#[utoipa::path(
    post,
    path = "/api/users/me/avatar/presign",
    request_body = AvatarPresignRequest,
    responses(
        (status = 200, description = "Upload target issued", body = AvatarPresignResponse),
        (status = 400, description = "Unsupported content type"),
        (status = 401, description = "Unauthorized"),
        (status = 413, description = "Avatar exceeds the size limit")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state, request), fields(user_id = %user_id))]
pub async fn presign_avatar(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(request): Json<AvatarPresignRequest>,
) -> Result<Json<AvatarPresignResponse>, UsersError> {
    let response = service::presign_avatar(&state, user_id, request).await?;
    Ok(Json(response))
}

/// Local-mode avatar upload (JWT required, raw body).
///
/// Deliberately not part of the OpenAPI document (same convention as the
/// comment-image upload): raw-body handlers are internal fallback plumbing.
/// A flagged image answers `422 {"error":"image_rejected"}` and is not stored.
#[tracing::instrument(skip(state, body), fields(user_id = %user_id, key = %object_key, bytes = body.len()))]
pub async fn upload_local_avatar(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(object_key): Path<String>,
    body: Bytes,
) -> Result<StatusCode, UsersError> {
    service::store_local_avatar(&state, user_id, &object_key, &body).await?;
    Ok(StatusCode::OK)
}

/// Issues the banner upload target (`POST /api/users/me/banner/presign`).
///
/// Same contract as the avatar presign: the client PUTs the file to
/// `uploadUrl` and then persists `publicUrl` through `PATCH /api/users/me`.
#[utoipa::path(
    post,
    path = "/api/users/me/banner/presign",
    request_body = BannerPresignRequest,
    responses(
        (status = 200, description = "Upload target issued", body = BannerPresignResponse),
        (status = 400, description = "Unsupported content type"),
        (status = 401, description = "Unauthorized"),
        (status = 413, description = "Banner exceeds the size limit")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state, request), fields(user_id = %user_id))]
pub async fn presign_banner(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(request): Json<BannerPresignRequest>,
) -> Result<Json<BannerPresignResponse>, UsersError> {
    let response = service::presign_banner(&state, user_id, request).await?;
    Ok(Json(response))
}

/// Local-mode banner upload (JWT required, raw body).
///
/// Deliberately not part of the OpenAPI document (same convention as the
/// avatar/comment-image uploads): raw-body handlers are internal fallback
/// plumbing. A flagged image answers `422 {"error":"image_rejected"}` and is
/// not stored.
#[tracing::instrument(skip(state, body), fields(user_id = %user_id, key = %object_key, bytes = body.len()))]
pub async fn upload_local_banner(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(object_key): Path<String>,
    body: Bytes,
) -> Result<StatusCode, UsersError> {
    service::store_local_banner(&state, user_id, &object_key, &body).await?;
    Ok(StatusCode::OK)
}

/// Changes the password of a password-based account
/// (`POST /api/users/me/password`).
#[utoipa::path(
    post,
    path = "/api/users/me/password",
    request_body = ChangePasswordRequest,
    responses(
        (status = 204, description = "Password changed, all refresh tokens revoked"),
        (status = 400, description = "Account has no password or the current password is wrong"),
        (status = 401, description = "Unauthorized"),
        (status = 422, description = "New password too short")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state, request), fields(user_id = %user_id))]
pub async fn change_password(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(request): Json<ChangePasswordRequest>,
) -> Result<StatusCode, UsersError> {
    service::change_password(&state, user_id, request).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Publishes the caller's E2E identity public key
/// (`PUT /api/users/me/public-key`, wave 3).
///
/// Idempotent: re-publishing the same (or a rotated) key simply overwrites the
/// stored value. The private key never leaves the client.
#[utoipa::path(
    put,
    path = "/api/users/me/public-key",
    request_body = PutPublicKeyRequest,
    responses(
        (status = 204, description = "Public key stored"),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "User not found"),
        (status = 422, description = "Key validation failed")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state, request), fields(user_id = %user_id))]
pub async fn put_public_key(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(request): Json<PutPublicKeyRequest>,
) -> Result<StatusCode, UsersError> {
    service::set_public_key(&state, user_id, request).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Returns a user's E2E identity public key
/// (`GET /api/users/{id}/public-key`, wave 3).
///
/// Public key material by design (no secrets); 404 for unknown or soft-deleted
/// users, all-`None` fields for active users without a published key.
#[utoipa::path(
    get,
    path = "/api/users/{id}/public-key",
    params(
        ("id" = String, Path, description = "User ID")
    ),
    responses(
        (status = 200, description = "Public key lookup result (fields null when unpublished)", body = PublicKeyResponse),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "User not found")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "users"
)]
#[tracing::instrument(skip(state))]
pub async fn get_public_key(
    Extension(state): Extension<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<PublicKeyResponse>, UsersError> {
    let response = service::get_public_key(&state.db, &id).await?;
    Ok(Json(response))
}

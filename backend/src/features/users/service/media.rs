use uuid::Uuid;

use crate::core::config::AppState;
#[cfg(feature = "moderation")]
use crate::core::moderation::{Verdict, check_image_blocking, discard_rejected_object};
use crate::core::error::AppError;
use crate::features::users::error::UsersError;
use crate::features::users::types::{
    ALLOWED_AVATAR_CONTENT_TYPES, ALLOWED_BANNER_CONTENT_TYPES, AvatarPresignRequest,
    AvatarPresignResponse, BannerPresignRequest, BannerPresignResponse, MAX_AVATAR_BYTES,
    MAX_BANNER_BYTES, MediaUploadMode,
};

/// Validates ownership and format of an avatar/banner object key.
fn valid_user_media_key(object_key: &str, user_id: Uuid, kind: &str) -> bool {
    let expected_prefix = format!("{kind}/{user_id}/");
    if object_key.len() > 256 || !object_key.starts_with(&expected_prefix) {
        return false;
    }

    let suffix = &object_key[expected_prefix.len()..];
    !suffix.is_empty()
        && !object_key.contains("..")
        && suffix.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_')
        })
}

/// Validates ownership and format of an avatar object key (`avatars/{user}/…`).
pub fn valid_avatar_key(object_key: &str, user_id: Uuid) -> bool {
    valid_user_media_key(object_key, user_id, "avatars")
}

/// Validates ownership and format of a banner object key (`banners/{user}/…`).
pub fn valid_banner_key(object_key: &str, user_id: Uuid) -> bool {
    valid_user_media_key(object_key, user_id, "banners")
}

/// Fields shared by the avatar/banner presign responses.
struct PresignedUserMedia {
    mode: MediaUploadMode,
    upload_url: String,
    key: String,
    public_url: String,
}

/// Shared presign flow for avatar/banner uploads.
async fn presign_user_media(
    state: &AppState,
    user_id: Uuid,
    kind: &str,
    allowed_content_types: &[&str],
    max_bytes: i64,
    content_type_raw: &str,
    file_size: i64,
) -> Result<PresignedUserMedia, UsersError> {
    let content_type = content_type_raw
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();

    if !allowed_content_types.contains(&content_type.as_str()) {
        return Err(UsersError::InvalidContentType(content_type_raw.to_string()));
    }
    if file_size <= 0 || file_size > max_bytes {
        return Err(UsersError::FileTooLarge((max_bytes / (1024 * 1024)) as u32));
    }

    let extension = match content_type.as_str() {
        "image/png" => "png",
        "image/webp" => "webp",
        _ => "jpg",
    };
    let key = format!("{kind}/{user_id}/{}.{extension}", Uuid::new_v4());

    let is_remote = state.r2_client.is_remote();
    let upload_url = match state
        .r2_client
        .presign_put_object(&key, &content_type)
        .await
        .map_err(|err| UsersError::Api(AppError::Internal(anyhow::anyhow!("{kind} presign failed: {err}"))))?
    {
        Some(url) => url,
        None => format!("/api/users/me/{}/local/{key}", kind.trim_end_matches('s')),
    };

    Ok(PresignedUserMedia {
        mode: if is_remote {
            MediaUploadMode::Remote
        } else {
            MediaUploadMode::Local
        },
        upload_url,
        key: key.clone(),
        public_url: state.r2_client.public_url(&key),
    })
}

/// Mints an avatar object key and returns the upload target plus public URL.
pub async fn presign_avatar(
    state: &AppState,
    user_id: Uuid,
    request: AvatarPresignRequest,
) -> Result<AvatarPresignResponse, UsersError> {
    let presigned = presign_user_media(
        state,
        user_id,
        "avatars",
        ALLOWED_AVATAR_CONTENT_TYPES,
        MAX_AVATAR_BYTES,
        &request.content_type,
        request.file_size,
    )
    .await?;

    Ok(AvatarPresignResponse {
        mode: presigned.mode,
        upload_url: Some(presigned.upload_url),
        key: presigned.key,
        public_url: presigned.public_url,
    })
}

/// Mints a banner object key and returns the upload target plus public URL.
pub async fn presign_banner(
    state: &AppState,
    user_id: Uuid,
    request: BannerPresignRequest,
) -> Result<BannerPresignResponse, UsersError> {
    let presigned = presign_user_media(
        state,
        user_id,
        "banners",
        ALLOWED_BANNER_CONTENT_TYPES,
        MAX_BANNER_BYTES,
        &request.content_type,
        request.file_size,
    )
    .await?;

    Ok(BannerPresignResponse {
        mode: presigned.mode,
        upload_url: Some(presigned.upload_url),
        key: presigned.key,
        public_url: presigned.public_url,
    })
}

/// Shared storage path of the local-mode avatar/banner uploads.
async fn store_local_user_media(
    state: &AppState,
    user_id: Uuid,
    kind: &str,
    object_key: &str,
    body: &[u8],
    max_bytes: i64,
) -> Result<(), UsersError> {
    let label = kind.trim_end_matches('s');

    if state.r2_client.is_remote() {
        return Err(UsersError::Api(AppError::BadRequest(format!(
            "local {label} upload is only available when R2 is not configured"
        ))));
    }
    if !valid_user_media_key(object_key, user_id, kind) {
        return Err(UsersError::Api(AppError::BadRequest(format!(
            "invalid {label} object key"
        ))));
    }
    if body.is_empty() {
        return Err(UsersError::Api(AppError::BadRequest(format!("empty {label} payload"))));
    }
    if body.len() as i64 > max_bytes {
        return Err(UsersError::FileTooLarge((max_bytes / (1024 * 1024)) as u32));
    }

    #[cfg(feature = "moderation")]
    if let Verdict::Rejected { reason, scores } = check_image_blocking(state, body).await {
        discard_rejected_object(state, object_key).await;
        tracing::info!(
            object_key = %object_key,
            reason = %reason,
            nsfw_score = %scores.nsfw,
            violence_score = %scores.violence,
            "local {label} rejected by moderation"
        );
        return Err(UsersError::ModerationRejected);
    }

    let path = state.r2_client.local_storage_root().join(object_key);
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    tokio::fs::write(&path, body).await?;

    tracing::info!(object_key = %object_key, bytes = body.len(), "{label} stored (local mode)");

    Ok(())
}

/// Stores an avatar uploaded through the local-mode endpoint.
pub async fn store_local_avatar(
    state: &AppState,
    user_id: Uuid,
    object_key: &str,
    body: &[u8],
) -> Result<(), UsersError> {
    store_local_user_media(
        state,
        user_id,
        "avatars",
        object_key,
        body,
        MAX_AVATAR_BYTES,
    )
    .await
}

/// Stores a banner uploaded through the local-mode endpoint.
pub async fn store_local_banner(
    state: &AppState,
    user_id: Uuid,
    object_key: &str,
    body: &[u8],
) -> Result<(), UsersError> {
    store_local_user_media(
        state,
        user_id,
        "banners",
        object_key,
        body,
        MAX_BANNER_BYTES,
    )
    .await
}

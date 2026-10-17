use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::moderation::{Verdict, check_image, discard_rejected_object};
use crate::features::auth::password;
use crate::features::content::repository as content_repository;
use crate::features::users::error::UsersError;
use crate::features::users::repository;
use crate::features::users::types::{
    ALLOWED_AVATAR_CONTENT_TYPES, ALLOWED_BANNER_CONTENT_TYPES, AvatarPresignRequest,
    AvatarPresignResponse, BannerPresignRequest, BannerPresignResponse, ChangePasswordRequest,
    DmPolicy, E2E_PUBLIC_KEY_ALG, MAX_AVATAR_BYTES, MAX_BANNER_BYTES, MAX_BIO_CHARS,
    MAX_DISPLAY_NAME_CHARS, MAX_PUBLIC_KEY_CHARS, MIN_PASSWORD_CHARS, MediaUploadMode,
    PublicKeyResponse, PutPublicKeyRequest, UpdateProfileRequest, UpdateSettingsRequest,
    UserProfile, UserSettingsDto, UserVideosResponse, VIDEO_LIST_PAGE_DEFAULT, VIDEO_LIST_PAGE_MAX,
    VideoListQuery, VideoListResponse,
};

/// Retrieves a user's public profile by ID from the perspective of `viewer_id`.
pub async fn get_user_profile(
    pool: &sqlx::SqlitePool,
    user_id: &str,
    viewer_id: Option<&str>,
) -> Result<Option<UserProfile>, sqlx::Error> {
    repository::find_user_profile_by_id(pool, user_id, viewer_id).await
}

/// Retrieves the authenticated user's full profile (includes email).
pub async fn get_my_profile(
    pool: &sqlx::SqlitePool,
    user_id: &str,
) -> Result<Option<UserProfile>, sqlx::Error> {
    repository::find_user_profile_by_id_full(pool, user_id, Some(user_id)).await
}

/// Retrieves all videos for a user.
///
/// `viewer_id == Some(user_id)` is the owner: all statuses, always visible.
/// For foreign viewers the profile's private-account gate applies: when the
/// viewer is not an approved follower the response is an **empty list with
/// `canViewContent: false`** (chosen over a 403 so the client can render the
/// profile gate uniformly from one shape; the profile endpoint answers the
/// same flag on 200). Unknown/soft-deleted users answer 404.
/// `public_app_url` is used to build absolute share links (with dev fallback).
pub async fn get_user_videos(
    pool: &sqlx::SqlitePool,
    user_id: &str,
    viewer_id: Option<&str>,
    public_app_url: Option<&str>,
) -> Result<UserVideosResponse, UsersError> {
    let is_owner = viewer_id == Some(user_id);

    if !is_owner {
        match repository::user_content_visibility(pool, user_id, viewer_id).await? {
            None => return Err(UsersError::NotFound("User not found".to_string())),
            Some(false) => {
                return Ok(UserVideosResponse {
                    videos: Vec::new(),
                    total: 0,
                    can_view_content: false,
                });
            }
            Some(true) => {}
        }
    }

    let share_base = content_repository::resolve_public_base_url(public_app_url);
    let videos = repository::get_user_videos(pool, user_id, is_owner, &share_base).await?;
    let total = videos.len();
    Ok(UserVideosResponse {
        videos,
        total,
        can_view_content: true,
    })
}

/// Validates and applies a partial profile update, returning the fresh profile.
///
/// Rules (see the agent-C2 brief):
/// * `displayName`: 1–50 characters after trimming.
/// * `bio`: ≤ 160 characters; `null`/empty clears it.
/// * `username`: normalised to lowercase, `[a-z0-9._]{3,30}`, unique
///   case-insensitively → 409 on conflict.
/// * `avatarUrl` / `bannerUrl`: `http(s)://` or relative `/…` URL, ≤ 512
///   characters; `null` or empty clears it.
pub async fn update_profile(
    state: &AppState,
    user_id: Uuid,
    request: UpdateProfileRequest,
) -> Result<UserProfile, UsersError> {
    let user_id = user_id.to_string();

    let display_name = match request.display_name {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() || trimmed.chars().count() > MAX_DISPLAY_NAME_CHARS {
                return Err(UsersError::Validation(format!(
                    "Display name must be 1–{MAX_DISPLAY_NAME_CHARS} characters"
                )));
            }
            Some(trimmed.to_string())
        }
        None => None,
    };

    let username = match request.username {
        Some(raw) => {
            let normalised = raw.trim().to_lowercase();
            if !is_valid_username(&normalised) {
                return Err(UsersError::Validation(
                    "Username must be 3–30 characters of a-z, 0-9, '.' or '_'".to_string(),
                ));
            }
            if repository::username_taken(&state.db, &normalised, &user_id).await? {
                return Err(UsersError::UsernameTaken);
            }
            Some(normalised)
        }
        None => None,
    };

    let bio = match request.bio {
        Some(None) => Some(None),
        Some(Some(raw)) => {
            let trimmed = raw.trim();
            if trimmed.chars().count() > MAX_BIO_CHARS {
                return Err(UsersError::Validation(format!(
                    "Bio must be at most {MAX_BIO_CHARS} characters"
                )));
            }
            if trimmed.is_empty() {
                Some(None)
            } else {
                Some(Some(trimmed.to_string()))
            }
        }
        None => None,
    };

    let avatar_url = match request.avatar_url {
        Some(None) => Some(None),
        Some(Some(raw)) => Some(normalize_profile_media_url(&raw, "Avatar")?),
        None => None,
    };

    let banner_url = match request.banner_url {
        Some(None) => Some(None),
        Some(Some(raw)) => Some(normalize_profile_media_url(&raw, "Banner")?),
        None => None,
    };

    let affected = repository::update_user_profile(
        &state.db,
        &user_id,
        display_name.as_deref(),
        username.as_deref(),
        bio.as_ref().map(|value| value.as_deref()),
        avatar_url.as_ref().map(|value| value.as_deref()),
        banner_url.as_ref().map(|value| value.as_deref()),
    )
    .await?;

    if affected == 0 {
        return Err(UsersError::NotFound("User not found".to_string()));
    }

    get_my_profile(&state.db, &user_id)
        .await?
        .ok_or_else(|| UsersError::NotFound("User not found".to_string()))
}

/// Validates a user-supplied avatar/banner URL through the shared media-URL
/// rules (`core::validation`): absolute `http(s)://` or relative `/…`, at most
/// 512 characters; an empty string clears the value (`None`). `label` is used
/// in the error message ("Avatar"/"Banner").
fn normalize_profile_media_url(raw: &str, label: &str) -> Result<Option<String>, UsersError> {
    crate::core::validation::normalize_media_url(raw, label).map_err(UsersError::Validation)
}

/// `[a-z0-9._]{3,30}` — callers pass the already lowercased/trimmed value.
fn is_valid_username(username: &str) -> bool {
    let length = username.chars().count();
    (3..=30).contains(&length)
        && username.chars().all(|character| {
            character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || matches!(character, '.' | '_')
        })
}

/// `base64url` (unpadded) with 1–[`MAX_PUBLIC_KEY_CHARS`] characters.
///
/// The server validates shape only; the key is never parsed or used.
pub fn is_valid_public_key(public_key: &str) -> bool {
    let length = public_key.chars().count();
    (1..=MAX_PUBLIC_KEY_CHARS).contains(&length)
        && public_key
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
}

/// Validates and stores the caller's identity public key
/// (`PUT /api/users/me/public-key`, wave 3 E2E).
///
/// Rules: `alg` must be the whitelisted `ecdh-p256`; `publicKey` must be
/// base64url with at most [`MAX_PUBLIC_KEY_CHARS`] characters. The value is
/// stored verbatim and never logged.
pub async fn set_public_key(
    state: &AppState,
    user_id: Uuid,
    request: PutPublicKeyRequest,
) -> Result<(), UsersError> {
    if request.alg != E2E_PUBLIC_KEY_ALG {
        return Err(UsersError::Validation(format!(
            "Unsupported key algorithm; expected '{E2E_PUBLIC_KEY_ALG}'"
        )));
    }
    if !is_valid_public_key(&request.public_key) {
        return Err(UsersError::Validation(format!(
            "publicKey must be 1–{MAX_PUBLIC_KEY_CHARS} base64url characters"
        )));
    }

    let now = chrono::Utc::now().timestamp();
    let affected = repository::upsert_identity_public_key(
        &state.db,
        &user_id.to_string(),
        &request.public_key,
        &request.alg,
        now,
    )
    .await?;

    if affected == 0 {
        return Err(UsersError::NotFound("User not found".to_string()));
    }

    // Never log the key material itself — length only.
    tracing::info!(
        user_id = %user_id,
        key_chars = request.public_key.chars().count(),
        alg = %request.alg,
        "identity public key stored"
    );

    Ok(())
}

/// Loads another user's identity public key (`GET /api/users/{id}/public-key`).
///
/// 404 for unknown/soft-deleted users (same semantics as `GET /users/{id}`);
/// an active user without a key answers with all-`None` fields.
pub async fn get_public_key(
    pool: &sqlx::SqlitePool,
    user_id: &str,
) -> Result<PublicKeyResponse, UsersError> {
    let row = repository::find_identity_public_key(pool, user_id)
        .await?
        .ok_or_else(|| UsersError::NotFound("User not found".to_string()))?;

    Ok(PublicKeyResponse {
        public_key: row.public_key,
        alg: row.alg,
        updated_at: row.updated_at,
    })
}

/// Loads the user's settings, lazily creating the default row on first access.
pub async fn get_settings(state: &AppState, user_id: Uuid) -> Result<UserSettingsDto, UsersError> {
    let now = chrono::Utc::now().timestamp();
    let row = repository::get_or_create_settings(&state.db, &user_id.to_string(), now).await?;
    Ok(settings_to_dto(row))
}

/// Partial settings update (only provided fields change).
pub async fn update_settings(
    state: &AppState,
    user_id: Uuid,
    request: UpdateSettingsRequest,
) -> Result<UserSettingsDto, UsersError> {
    let user_id_string = user_id.to_string();
    let now = chrono::Utc::now().timestamp();

    // Ensure the row exists before the partial UPDATE.
    repository::get_or_create_settings(&state.db, &user_id_string, now).await?;

    let patch = repository::SettingsPatch {
        private_account: request.private_account,
        dm_policy: request.dm_policy.map(|policy| policy.as_str()),
        allow_downloads: request.allow_downloads,
        notify_push: request.notify_push,
        notify_email: request.notify_email,
        notify_mentions: request.notify_mentions,
        autoplay_muted: request.autoplay_muted,
        autoplay: request.autoplay,
        r#loop: request.r#loop,
    };
    repository::update_settings(&state.db, &user_id_string, &patch, now).await?;

    let row = repository::get_or_create_settings(&state.db, &user_id_string, now).await?;
    Ok(settings_to_dto(row))
}

fn settings_to_dto(row: repository::SettingsRow) -> UserSettingsDto {
    UserSettingsDto {
        private_account: row.private_account,
        dm_policy: DmPolicy::from_str_or_default(&row.dm_policy),
        allow_downloads: row.allow_downloads,
        notify_push: row.notify_push,
        notify_email: row.notify_email,
        notify_mentions: row.notify_mentions,
        autoplay_muted: row.autoplay_muted,
        autoplay: row.autoplay,
        r#loop: row.r#loop,
    }
}

/// Validates ownership and format of an avatar/banner object key.
///
/// Keys are minted by the presign flows as `{kind}/{user_id}/{uuid}.{ext}`
/// where `kind` is `avatars` or `banners`. The prefix check matters for
/// security: a forged key must never let a user overwrite another user's (or
/// another feature's) object.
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
///
/// Validates the declared MIME type and size, mints `{kind}/{user_id}/{uuid}.{ext}`
/// and returns the upload target (presigned S3 URL in remote mode, local
/// backend PUT path otherwise) plus the public URL.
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
        .map_err(|err| UsersError::Internal(anyhow::anyhow!("{kind} presign failed: {err}")))?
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
///
/// Only reachable when R2 is not configured; writes into the same storage
/// root the R2 client would use so `public_url`/`download_file` work
/// unchanged (mirrors the comment-image flow).
///
/// Moderation (`core::moderation::check_image`) runs **before** the write: a
/// flagged image is discarded (defensive delete of a possibly reused key) and
/// answered with the frozen `422 image_rejected` body. Remote presigned
/// uploads bypass the backend and are the documented moderation skip.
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
        return Err(UsersError::BadRequest(format!(
            "local {label} upload is only available when R2 is not configured"
        )));
    }
    if !valid_user_media_key(object_key, user_id, kind) {
        return Err(UsersError::BadRequest(format!(
            "invalid {label} object key"
        )));
    }
    if body.is_empty() {
        return Err(UsersError::BadRequest(format!("empty {label} payload")));
    }
    if body.len() as i64 > max_bytes {
        return Err(UsersError::FileTooLarge((max_bytes / (1024 * 1024)) as u32));
    }

    if let Verdict::Rejected { reason, scores } = check_image(state, body) {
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

/// Changes the password of a password-based account.
///
/// Google-only accounts (no `admin_users` row) get a 400 with a clear message.
/// All refresh tokens are invalidated after a successful change.
pub async fn change_password(
    state: &AppState,
    user_id: Uuid,
    request: ChangePasswordRequest,
) -> Result<(), UsersError> {
    if request.new_password.chars().count() < MIN_PASSWORD_CHARS {
        return Err(UsersError::Validation(format!(
            "New password must be at least {MIN_PASSWORD_CHARS} characters"
        )));
    }

    let user_id_string = user_id.to_string();
    let Some(credentials) = repository::find_admin_credentials(&state.db, &user_id_string).await?
    else {
        return Err(UsersError::BadRequest(
            "This account has no password (Google sign-in only); no password change possible"
                .to_string(),
        ));
    };

    if !password::verify_password(&request.current_password, &credentials.password_hash)? {
        return Err(UsersError::BadRequest(
            "Current password is incorrect".to_string(),
        ));
    }

    let password_hash = password::hash_password(&request.new_password)?;
    repository::update_admin_password_hash(&state.db, &user_id_string, &password_hash).await?;
    let revoked = repository::revoke_all_refresh_tokens(&state.db, &user_id_string).await?;

    tracing::info!(user_id = %user_id, revoked_tokens = revoked, "password changed");

    Ok(())
}

/// Soft-deletes the account; password-based accounts must confirm with their
/// password. All refresh tokens are invalidated.
pub async fn delete_account(
    state: &AppState,
    user_id: Uuid,
    password: Option<String>,
) -> Result<(), UsersError> {
    let user_id_string = user_id.to_string();

    if let Some(credentials) =
        repository::find_admin_credentials(&state.db, &user_id_string).await?
    {
        let Some(password) = password else {
            return Err(UsersError::BadRequest(
                "Password is required to delete this account".to_string(),
            ));
        };
        if !password::verify_password(&password, &credentials.password_hash)? {
            return Err(UsersError::BadRequest("Password is incorrect".to_string()));
        }
    }

    let now = chrono::Utc::now().timestamp();
    let affected = repository::soft_delete_user(&state.db, &user_id_string, now).await?;
    let revoked = repository::revoke_all_refresh_tokens(&state.db, &user_id_string).await?;

    tracing::info!(
        user_id = %user_id,
        affected,
        revoked_tokens = revoked,
        "account soft-deleted"
    );

    Ok(())
}

/// One page of the saved-videos list.
pub async fn get_saved_videos(
    state: &AppState,
    user_id: Uuid,
    query: VideoListQuery,
) -> Result<VideoListResponse, UsersError> {
    let user_id = user_id.to_string();
    let (limit, cursor) = prepare_list_query(&query);
    let share_base =
        content_repository::resolve_public_base_url(state.config.public_app_url.as_deref());

    let mut rows =
        content_repository::list_saved_videos(&state.db, &user_id, cursor, &share_base, limit + 1)
            .await?;

    Ok(paginate_list(&mut rows, limit))
}

/// One page of the liked-videos list.
pub async fn get_liked_videos(
    state: &AppState,
    user_id: Uuid,
    query: VideoListQuery,
) -> Result<VideoListResponse, UsersError> {
    let user_id = user_id.to_string();
    let (limit, cursor) = prepare_list_query(&query);
    let share_base =
        content_repository::resolve_public_base_url(state.config.public_app_url.as_deref());

    let mut rows =
        content_repository::list_liked_videos(&state.db, &user_id, cursor, &share_base, limit + 1)
            .await?;

    Ok(paginate_list(&mut rows, limit))
}

/// Parses cursor/limit of a saved/liked list query (invalid cursors fall back
/// to the first page, mirroring the feed).
fn prepare_list_query(query: &VideoListQuery) -> (i64, Option<(i64, String)>) {
    let limit = query
        .limit
        .unwrap_or(VIDEO_LIST_PAGE_DEFAULT)
        .clamp(1, VIDEO_LIST_PAGE_MAX);

    let cursor = query.cursor.as_deref().and_then(parse_list_cursor);
    if query.cursor.is_some() && cursor.is_none() {
        tracing::warn!("video list cursor could not be parsed – serving a fresh first page");
    }

    (limit, cursor)
}

/// Truncates to `limit` and derives the `nextCursor` from the last kept row.
fn paginate_list(rows: &mut Vec<content_repository::ListedVideo>, limit: i64) -> VideoListResponse {
    let next_cursor = if rows.len() as i64 > limit {
        rows.pop();
        rows.last()
            .map(|row| encode_list_cursor(row.created_at, &row.video.id))
    } else {
        None
    };

    VideoListResponse {
        videos: rows.drain(..).map(|row| row.video).collect(),
        next_cursor,
    }
}

/// `"<created_at>:<video_id>"` (same keyset encoding as the discover search).
fn encode_list_cursor(created_at: i64, video_id: &str) -> String {
    format!("{created_at}:{video_id}")
}

fn parse_list_cursor(raw: &str) -> Option<(i64, String)> {
    let (created_at, video_id) = raw.split_once(':')?;
    let created_at = created_at.parse::<i64>().ok()?;
    if video_id.is_empty() {
        return None;
    }
    Some((created_at, video_id.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_username_validation() {
        for valid in ["abc", "a.b_c", "user123", "a23456789012345678901234567890"] {
            assert!(is_valid_username(valid), "'{valid}' must be valid");
        }
        for invalid in [
            "",
            "ab",
            "a234567890123456789012345678901",
            "Upper",
            "with space",
            "with-dash",
            "ümlaut",
        ] {
            assert!(!is_valid_username(invalid), "'{invalid}' must be invalid");
        }
    }

    #[test]
    fn test_public_key_validation() {
        assert!(is_valid_public_key("AQID"));
        assert!(is_valid_public_key("abc-_DEF012"));
        assert!(is_valid_public_key(&"a".repeat(MAX_PUBLIC_KEY_CHARS)));

        assert!(!is_valid_public_key(""));
        assert!(!is_valid_public_key(&"a".repeat(MAX_PUBLIC_KEY_CHARS + 1)));
        for invalid in ["with space", "plus+", "slash/", "equals=", "ümlaut", "dot."] {
            assert!(!is_valid_public_key(invalid), "'{invalid}' must be invalid");
        }
    }

    #[test]
    fn test_avatar_key_validation() {
        let user = Uuid::parse_str("00000000-0000-0000-0000-000000000001").unwrap();
        assert!(valid_avatar_key(
            "avatars/00000000-0000-0000-0000-000000000001/abc-123.jpg",
            user
        ));
        assert!(!valid_avatar_key(
            "avatars/00000000-0000-0000-0000-000000000002/abc.jpg",
            user
        ));
        assert!(!valid_avatar_key(
            "avatars/00000000-0000-0000-0000-000000000001/../evil.jpg",
            user
        ));
        assert!(!valid_avatar_key(
            "avatars/00000000-0000-0000-0000-000000000001/",
            user
        ));
    }

    #[test]
    fn test_list_cursor_roundtrip() {
        let encoded = encode_list_cursor(1_760_000_000, "video-1");
        let (created_at, video_id) = parse_list_cursor(&encoded).expect("cursor parses");
        assert_eq!(created_at, 1_760_000_000);
        assert_eq!(video_id, "video-1");
        assert!(parse_list_cursor("not-a-cursor").is_none());
        assert!(parse_list_cursor("123:").is_none());
    }
}

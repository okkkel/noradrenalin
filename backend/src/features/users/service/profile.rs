use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::AppError;
use crate::features::content::repository as content_repository;
use crate::features::users::error::UsersError;
use crate::features::users::repository;
use crate::features::users::types::{
    E2E_PUBLIC_KEY_ALG, MAX_BIO_CHARS, MAX_DISPLAY_NAME_CHARS, MAX_PUBLIC_KEY_CHARS,
    PublicKeyResponse, PutPublicKeyRequest, UpdateProfileRequest, UserProfile, UserVideosResponse,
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
pub async fn get_user_videos(
    pool: &sqlx::SqlitePool,
    user_id: &str,
    viewer_id: Option<&str>,
    public_app_url: Option<&str>,
) -> Result<UserVideosResponse, UsersError> {
    let is_owner = viewer_id == Some(user_id);

    if !is_owner {
        match repository::user_content_visibility(pool, user_id, viewer_id).await? {
            None => {
                return Err(UsersError::Api(AppError::NotFound(
                    "User not found".to_string(),
                )));
            }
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
                return Err(UsersError::Api(AppError::UnprocessableEntity(format!(
                    "Display name must be 1–{MAX_DISPLAY_NAME_CHARS} characters"
                ))));
            }
            Some(trimmed.to_string())
        }
        None => None,
    };

    let username = match request.username {
        Some(raw) => {
            let normalised = raw.trim().to_lowercase();
            if !is_valid_username(&normalised) {
                return Err(UsersError::Api(AppError::UnprocessableEntity(
                    "Username must be 3–30 characters of a-z, 0-9, '.' or '_'".to_string(),
                )));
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
                return Err(UsersError::Api(AppError::UnprocessableEntity(format!(
                    "Bio must be at most {MAX_BIO_CHARS} characters"
                ))));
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
        return Err(UsersError::Api(AppError::NotFound(
            "User not found".to_string(),
        )));
    }

    get_my_profile(&state.db, &user_id)
        .await?
        .ok_or_else(|| UsersError::Api(AppError::NotFound("User not found".to_string())))
}

/// Validates a user-supplied avatar/banner URL.
fn normalize_profile_media_url(raw: &str, label: &str) -> Result<Option<String>, UsersError> {
    crate::core::validation::normalize_media_url(raw, label)
        .map_err(|e| UsersError::Api(AppError::UnprocessableEntity(e)))
}

/// `[a-z0-9._]{3,30}` — callers pass the already lowercased/trimmed value.
pub fn is_valid_username(username: &str) -> bool {
    let length = username.chars().count();
    (3..=30).contains(&length)
        && username.chars().all(|character| {
            character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || matches!(character, '.' | '_')
        })
}

/// `base64url` (unpadded) with 1–[`MAX_PUBLIC_KEY_CHARS`] characters.
pub fn is_valid_public_key(public_key: &str) -> bool {
    let length = public_key.chars().count();
    (1..=MAX_PUBLIC_KEY_CHARS).contains(&length)
        && public_key
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
}

/// Validates and stores the caller's identity public key.
pub async fn set_public_key(
    state: &AppState,
    user_id: Uuid,
    request: PutPublicKeyRequest,
) -> Result<(), UsersError> {
    if request.alg != E2E_PUBLIC_KEY_ALG {
        return Err(UsersError::Api(AppError::UnprocessableEntity(format!(
            "Unsupported key algorithm; expected '{E2E_PUBLIC_KEY_ALG}'"
        ))));
    }
    if !is_valid_public_key(&request.public_key) {
        return Err(UsersError::Api(AppError::UnprocessableEntity(format!(
            "publicKey must be 1–{MAX_PUBLIC_KEY_CHARS} base64url characters"
        ))));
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
        return Err(UsersError::Api(AppError::NotFound(
            "User not found".to_string(),
        )));
    }

    tracing::info!(
        user_id = %user_id,
        key_chars = request.public_key.chars().count(),
        alg = %request.alg,
        "identity public key stored"
    );

    Ok(())
}

/// Loads another user's identity public key.
pub async fn get_public_key(
    pool: &sqlx::SqlitePool,
    user_id: &str,
) -> Result<PublicKeyResponse, UsersError> {
    let row = repository::find_identity_public_key(pool, user_id)
        .await?
        .ok_or_else(|| UsersError::Api(AppError::NotFound("User not found".to_string())))?;

    Ok(PublicKeyResponse {
        public_key: row.public_key,
        alg: row.alg,
        updated_at: row.updated_at,
    })
}

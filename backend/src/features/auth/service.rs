use crate::core::{
    config::AppState,
    error::{AppError, AuthError},
    security,
};
use crate::features::auth::repository::AuthRepository;
use crate::features::auth::types::{RefreshedTokens, User};
use crate::features::auth::{password, repository};
use tracing::{debug, info, warn};

/// Whether the account has been soft-deleted (wave-2 `users.deleted_at`).
///
/// The auth repository (frozen) has no deleted filter, so the guard queries
/// the column directly; every login/refresh path rejects deleted accounts.
async fn is_deleted(state: &AppState, user_id: &str) -> Result<bool, AppError> {
    let deleted = sqlx::query_scalar!(
        r#"SELECT EXISTS(SELECT 1 FROM users WHERE id = ? AND deleted_at IS NOT NULL) AS "deleted!: bool""#,
        user_id
    )
    .fetch_one(&state.db)
    .await?;

    Ok(deleted)
}

/// Authenticates a user via Google OAuth ID token.
///
/// Validates the ID token with Google, extracts user info, and either finds
/// an existing user or creates a new one.
///
/// # Arguments
/// * `state` - Application state with Google client and DB.
/// * `id_token` - Raw Google ID token from the client.
///
/// # Returns
/// `User` record with access to the platform.
///
/// # Errors
/// Returns `AuthError::InvalidToken` if token validation fails or required
/// claims (email, name) are missing.
pub async fn authenticate_google_user(
    state: &AppState,
    repo: &dyn AuthRepository,
    id_token: &str,
) -> Result<User, AppError> {
    debug!("Auth service: Validating Google ID token");

    let claims = state
        .google_client
        .validate_id_token(id_token)
        .await
        .map_err(|err| {
            warn!(error = %err, "Auth service: Google ID token validation failed");
            AuthError::InvalidToken(err.to_string())
        })?;

    let email = claims.email.ok_or_else(|| {
        warn!("Auth service: Google token missing email claim");
        AuthError::InvalidToken("Google token is missing an email claim".to_string())
    })?;

    let name = claims.name.ok_or_else(|| {
        warn!("Auth service: Google token missing name claim");
        AuthError::InvalidToken("Google token is missing a name claim".to_string())
    })?;

    debug!(email = %email, name = %name, "Auth service: Getting or creating user");

    let user = repo
        .get_or_create_user(&claims.sub, &email, &name, &claims.picture)
        .await?;

    // Wave-2 soft delete: deleted accounts must not log back in (the row still
    // exists, so `get_or_create_user` would otherwise resurrect the session).
    if is_deleted(state, &user.id).await? {
        warn!(user_id = %user.id, "Auth service: Deleted account attempted Google login");
        return Err(AuthError::Forbidden.into());
    }

    info!(user_id = %user.id, email = %email, "Auth service: Google authentication successful");

    Ok(user)
}

/// Authenticates an admin user via email and password.
///
/// Looks up the admin by email, verifies the password hash, and returns
/// the associated user record if valid and not banned.
///
/// # Arguments
/// * `state` - Application state with DB.
/// * `email` - Admin email address.
/// * `password_raw` - Raw password to verify.
///
/// # Returns
/// `User` record for the admin.
///
/// # Errors
/// Returns `AuthError::InvalidCredentials` for wrong email/password,
/// `AuthError::Forbidden` if the admin is banned.
pub async fn authenticate_admin_user(
    state: &AppState,
    email: &str,
    password_raw: &str,
) -> Result<User, AppError> {
    let email = email.trim().to_lowercase();
    debug!(email = %email, "Auth service: Authenticating admin user");

    if email.is_empty() || password_raw.is_empty() {
        warn!(email = %email, "Auth service: Empty email or password provided");
        return Err(AuthError::InvalidCredentials.into());
    }

    let admin = repository::find_admin_by_email(&state.db, &email)
        .await?
        .ok_or_else(|| {
            warn!(email = %email, "Auth service: Admin user not found");
            AuthError::InvalidCredentials
        })?;

    let valid = password::verify_password(password_raw, &admin.password_hash)?;
    if !valid {
        warn!(email = %email, "Auth service: Invalid password for admin");
        return Err(AuthError::InvalidCredentials.into());
    }

    let user = repository::find_user_by_id(&state.db, &admin.user_id)
        .await?
        .ok_or_else(|| {
            warn!(user_id = %admin.user_id, "Auth service: Admin user ID not found in users table");
            AuthError::InvalidCredentials
        })?;

    if user.is_banned {
        warn!(user_id = %user.id, email = %email, "Auth service: Banned admin user attempted login");
        return Err(AuthError::Forbidden.into());
    }

    // Wave-2 soft delete: same rejection as banned accounts.
    if is_deleted(state, &user.id).await? {
        warn!(user_id = %user.id, email = %email, "Auth service: Deleted admin user attempted login");
        return Err(AuthError::Forbidden.into());
    }

    repository::touch_admin_login(&state.db, &user.id).await?;

    info!(user_id = %user.id, email = %email, "Auth service: Admin authentication successful");

    Ok(user)
}

/// Issues a fresh access + refresh token pair for an already-authenticated user
/// and persists the hashed refresh token. Centralises the token-issuing logic so
/// handlers never touch the repository directly (layering: handler -> service).
pub async fn issue_session_tokens(
    state: &AppState,
    user: &User,
) -> Result<(String, String), AppError> {
    let access_token =
        crate::core::security::create_access_token(&user.id, &user.email, &state.config)?;
    let refresh_token = crate::core::security::create_refresh_token();
    let token_hash = crate::core::security::hash_token(&refresh_token);
    crate::features::auth::repository::save_refresh_token(
        &state.db,
        &user.id,
        &token_hash,
        state.config.jwt_refresh_expiration_days,
    )
    .await?;
    Ok((access_token, refresh_token))
}

/// Best-effort revocation of a refresh token (used by logout).
pub async fn revoke_refresh_token(state: &AppState, token_hash: &str) {
    let _ = crate::features::auth::repository::revoke_refresh_token(&state.db, token_hash).await;
}

/// Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD if none exist.
///
/// Called on application startup. Only runs if both admin_email and
/// admin_password are configured.
///
/// The environment is authoritative for this bootstrap account: if an admin
/// with the configured email already exists but the stored hash no longer
/// matches `ADMIN_PASSWORD` (e.g. the password was rotated in `.env`), the hash
/// is updated on startup. Without this, a first boot would pin the very first
/// password forever and later `.env` changes would silently do nothing.
pub async fn bootstrap_admin_if_needed(state: &AppState) -> Result<(), AppError> {
    let Some(email) = state.config.admin_email.as_ref() else {
        debug!("Auth service: No admin email configured, skipping bootstrap");
        return Ok(());
    };
    let Some(password_raw) = state.config.admin_password.as_ref() else {
        debug!("Auth service: No admin password configured, skipping bootstrap");
        return Ok(());
    };

    let email = email.trim().to_lowercase();
    if email.is_empty() || password_raw.is_empty() {
        warn!("Auth service: Admin email or password is empty, skipping bootstrap");
        return Ok(());
    }

    let count = repository::count_admin_users(&state.db).await?;
    if count == 0 {
        info!(email = %email, "Auth service: Bootstrapping initial admin user");

        let password_hash = password::hash_password(password_raw)?;
        let name = email.split('@').next().unwrap_or("admin").to_string();

        repository::create_admin_user(&state.db, &email, &name, &password_hash).await?;

        info!(email = %email, "Auth service: Initial admin user bootstrapped");
        return Ok(());
    }

    let Some(admin) = repository::find_admin_by_email(&state.db, &email).await? else {
        debug!(
            email = %email,
            "Auth service: Admin users exist, but none matches ADMIN_EMAIL; skipping password sync"
        );
        return Ok(());
    };

    // Treat an unparsable/corrupt hash as a mismatch so the operator can always
    // recover by setting a new password in `.env` and restarting.
    let matches = password::verify_password(password_raw, &admin.password_hash).unwrap_or(false);
    if !matches {
        info!(email = %email, "Auth service: ADMIN_PASSWORD changed, updating admin hash");
        let password_hash = password::hash_password(password_raw)?;
        repository::update_admin_password_hash(&state.db, &admin.user_id, &password_hash).await?;
    } else {
        debug!(email = %email, "Auth service: Admin password matches the environment");
    }

    Ok(())
}

/// Refreshes access and refresh tokens (rotation).
///
/// Implements refresh token rotation: the old token is revoked (revoked=1)
/// and a new token pair is issued. This mitigates replay attacks.
///
/// # Arguments
/// * `state` - Application state with DB, config, and JWT keys.
/// * `old_refresh_token` - Raw refresh token from the client's cookie.
///
/// # Returns
/// `RefreshedTokens` containing new access token and raw refresh token.
///
/// # Errors
/// Returns `AuthError::InvalidRefreshToken` if token is unknown/expired/revoked,
/// `AuthError::Forbidden` if the user is banned.
pub async fn refresh_tokens(
    state: &AppState,
    old_refresh_token: &str,
) -> Result<RefreshedTokens, AppError> {
    debug!("Auth service: Refreshing access token");

    // 1. Hash the raw token with SHA-256
    let old_token_hash = security::hash_token(old_refresh_token);

    // 2. Find the user by token hash in the database
    let user = repository::find_user_by_token_hash(&state.db, &old_token_hash)
        .await?
        .ok_or_else(|| {
            warn!("Auth service: Invalid or expired refresh token");
            AuthError::InvalidRefreshToken
        })?;

    // 3. Check whether the user is banned
    if user.is_banned {
        warn!(user_id = %user.id, "Auth service: Banned user attempted token refresh");
        return Err(AuthError::Forbidden.into());
    }

    // Wave-2 soft delete: refresh must not re-issue tokens for deleted accounts.
    if is_deleted(state, &user.id).await? {
        warn!(user_id = %user.id, "Auth service: Deleted user attempted token refresh");
        return Err(AuthError::Forbidden.into());
    }

    // 4. Generate new tokens
    let new_access_token = security::create_access_token(&user.id, &user.email, &state.config)?;
    let new_refresh_token = security::create_refresh_token();
    let new_token_hash = security::hash_token(&new_refresh_token);

    // 5. Atomically revoke the old token and store the new one (compare-and-swap
    //    guards against concurrent replays of a single refresh token).
    let rotated = repository::rotate_refresh_token(
        &state.db,
        &old_token_hash,
        &user.id,
        &new_token_hash,
        state.config.jwt_refresh_expiration_days,
    )
    .await?;
    if !rotated {
        warn!(user_id = %user.id, "Auth service: Refresh token replay detected");
        return Err(AuthError::InvalidRefreshToken.into());
    }

    // 7. Return the raw, unhashed token to the handler for the cookie
    info!(user_id = %user.id, "Auth service: Token refresh successful");

    Ok(RefreshedTokens {
        access_token: new_access_token,
        refresh_token: new_refresh_token,
    })
}

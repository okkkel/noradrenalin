use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::AppError;
use crate::features::auth::password;
use crate::features::users::error::UsersError;
use crate::features::users::repository;
use crate::features::users::types::{ChangePasswordRequest, MIN_PASSWORD_CHARS};

/// Changes the password of a password-based account.
pub async fn change_password(
    state: &AppState,
    user_id: Uuid,
    request: ChangePasswordRequest,
) -> Result<(), UsersError> {
    if request.new_password.chars().count() < MIN_PASSWORD_CHARS {
        return Err(UsersError::Api(AppError::UnprocessableEntity(format!(
            "New password must be at least {MIN_PASSWORD_CHARS} characters"
        ))));
    }

    let user_id_string = user_id.to_string();
    let Some(credentials) = repository::find_admin_credentials(&state.db, &user_id_string).await?
    else {
        return Err(UsersError::Api(AppError::BadRequest(
            "This account has no password (Google sign-in only); no password change possible"
                .to_string(),
        )));
    };

    if !password::verify_password(&request.current_password, &credentials.password_hash)? {
        return Err(UsersError::Api(AppError::BadRequest(
            "Current password is incorrect".to_string(),
        )));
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
            return Err(UsersError::Api(AppError::BadRequest(
                "Password is required to delete this account".to_string(),
            )));
        };
        if !password::verify_password(&password, &credentials.password_hash)? {
            return Err(UsersError::Api(AppError::BadRequest(
                "Password is incorrect".to_string(),
            )));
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

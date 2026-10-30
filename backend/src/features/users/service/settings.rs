use uuid::Uuid;

use crate::core::config::AppState;
use crate::features::users::error::UsersError;
use crate::features::users::repository;
use crate::features::users::types::{
    DmPolicy, UpdateSettingsRequest, UserSettingsDto,
};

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

//! Business logic of the notifications feature.

use sqlx::SqlitePool;
use tracing::warn;

use crate::core::config::AppState;
use crate::core::error::AppError;
use crate::features::notifications::repository::{self, NotificationCursor, NotificationRow};
use crate::features::notifications::types::{
    DEFAULT_LIST_LIMIT, ListNotificationsQuery, MAX_LIST_LIMIT, NotificationActor, NotificationDto,
    NotificationListResponse, UnreadCountResponse,
};

impl From<NotificationRow> for NotificationDto {
    fn from(row: NotificationRow) -> Self {
        let actor = row.actor_id.map(|id| NotificationActor {
            id,
            display_name: row.actor_name.unwrap_or_default(),
            username: row.actor_username,
            avatar_url: row.actor_avatar_url,
        });

        NotificationDto {
            id: row.id,
            kind: row.kind,
            actor,
            video_id: row.video_id,
            comment_id: row.comment_id,
            conversation_id: row.conversation_id,
            read: row.read_at.is_some(),
            created_at: format_created_at(row.created_at),
        }
    }
}

/// Formats a unix timestamp like the other DTOs (RFC 3339, raw fallback).
fn format_created_at(created_at: i64) -> String {
    chrono::DateTime::from_timestamp(created_at, 0)
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_else(|| created_at.to_string())
}

/// Parses the opaque `"{created_at}:{id}"` cursor.
fn parse_cursor(raw: &str) -> Result<NotificationCursor<'_>, AppError> {
    let invalid = || AppError::BadRequest("Invalid cursor".to_string());
    let (created_at, id) = raw.split_once(':').ok_or_else(invalid)?;
    let created_at = created_at.parse::<i64>().map_err(|_| invalid())?;
    if id.is_empty() {
        return Err(invalid());
    }
    Ok(NotificationCursor { created_at, id })
}

/// Encodes the last row of a page into the opaque next-page cursor.
fn encode_cursor(row: &NotificationRow) -> String {
    format!("{}:{}", row.created_at, row.id)
}

/// Lists one page of the current user's notifications, newest first.
pub async fn list_notifications(
    state: &AppState,
    user_id: uuid::Uuid,
    query: ListNotificationsQuery,
) -> Result<NotificationListResponse, AppError> {
    let limit = query
        .limit
        .unwrap_or(DEFAULT_LIST_LIMIT)
        .clamp(1, MAX_LIST_LIMIT);
    let cursor = match query
        .cursor
        .as_deref()
        .map(str::trim)
        .filter(|raw| !raw.is_empty())
    {
        Some(raw) => Some(parse_cursor(raw)?),
        None => None,
    };

    let mut rows =
        repository::list_notifications(&state.db, &user_id.to_string(), cursor, limit + 1).await?;

    let has_more = rows.len() as i64 > limit;
    if has_more {
        rows.truncate(limit as usize);
    }
    let next_cursor = if has_more {
        rows.last().map(encode_cursor)
    } else {
        None
    };

    Ok(NotificationListResponse {
        items: rows.into_iter().map(NotificationDto::from).collect(),
        next_cursor,
    })
}

/// Number of unread notifications of the current user.
pub async fn unread_count(
    state: &AppState,
    user_id: uuid::Uuid,
) -> Result<UnreadCountResponse, AppError> {
    let count = repository::unread_count(&state.db, &user_id.to_string()).await?;
    Ok(UnreadCountResponse { count })
}

/// Marks one own notification read (idempotent, unknown ids are a no-op).
pub async fn mark_read(
    state: &AppState,
    user_id: uuid::Uuid,
    notification_id: &str,
) -> Result<(), AppError> {
    repository::mark_read(&state.db, &user_id.to_string(), notification_id).await?;
    Ok(())
}

/// Marks all own notifications read.
pub async fn mark_all_read(state: &AppState, user_id: uuid::Uuid) -> Result<(), AppError> {
    repository::mark_all_read(&state.db, &user_id.to_string()).await?;
    Ok(())
}

/// Inserts one notification, skipping self-notifications.
///
/// Errors are returned so callers that need the notification synchronously can
/// propagate them; generation hooks should use
/// [`create_notification_best_effort`] or [`notify_video_creator`] instead.
#[allow(clippy::too_many_arguments)]
pub async fn create_notification(
    state: &AppState,
    recipient_id: &str,
    actor_id: Option<&str>,
    kind: &str,
    video_id: Option<&str>,
    comment_id: Option<&str>,
    conversation_id: Option<&str>,
) -> Result<(), AppError> {
    insert_notification(
        &state.db,
        recipient_id,
        actor_id,
        kind,
        video_id,
        comment_id,
        conversation_id,
    )
    .await?;
    Ok(())
}

/// Best-effort insert used by generation hooks (failures only log a warning).
#[allow(clippy::too_many_arguments)]
pub async fn create_notification_best_effort(
    pool: &SqlitePool,
    recipient_id: &str,
    actor_id: Option<&str>,
    kind: &str,
    video_id: Option<&str>,
    comment_id: Option<&str>,
    conversation_id: Option<&str>,
) {
    if let Err(error) = insert_notification(
        pool,
        recipient_id,
        actor_id,
        kind,
        video_id,
        comment_id,
        conversation_id,
    )
    .await
    {
        warn!(
            error = %error,
            recipient_id = %recipient_id,
            actor_id = ?actor_id,
            kind = %kind,
            "notifications: insert failed (primary action still succeeds)"
        );
    }
}

/// Shared self-notification guard + repository insert.
#[allow(clippy::too_many_arguments)]
async fn insert_notification(
    pool: &SqlitePool,
    recipient_id: &str,
    actor_id: Option<&str>,
    kind: &str,
    video_id: Option<&str>,
    comment_id: Option<&str>,
    conversation_id: Option<&str>,
) -> Result<(), sqlx::Error> {
    if actor_id == Some(recipient_id) {
        return Ok(());
    }

    repository::insert_notification(
        pool,
        recipient_id,
        actor_id,
        kind,
        video_id,
        comment_id,
        conversation_id,
    )
    .await
}

/// Notifies the creator of a video (best-effort; never breaks the action).
pub async fn notify_video_creator(
    state: &AppState,
    video_id: &str,
    actor_id: &str,
    kind: &str,
    comment_id: Option<&str>,
) {
    match repository::video_creator(&state.db, video_id).await {
        Ok(Some(creator_id)) => {
            if let Err(error) = create_notification(
                state,
                &creator_id,
                Some(actor_id),
                kind,
                Some(video_id),
                comment_id,
                None,
            )
            .await
            {
                warn!(
                    error = %error,
                    video_id = %video_id,
                    kind = %kind,
                    "notifications: video creator insert failed (primary action still succeeds)"
                );
            }
        }
        Ok(None) => {}
        Err(error) => warn!(
            error = %error,
            video_id = %video_id,
            "notifications: video creator lookup failed (primary action still succeeds)"
        ),
    }
}

/// Notifies mentioned users, respecting each recipient's `notify_mentions`.
pub async fn notify_mentions(
    state: &AppState,
    mentioned_user_ids: &[String],
    actor_id: &str,
    video_id: &str,
    comment_id: &str,
) {
    for mentioned_id in mentioned_user_ids {
        let enabled = match repository::mentions_enabled(&state.db, mentioned_id).await {
            Ok(enabled) => enabled,
            Err(error) => {
                warn!(
                    error = %error,
                    user_id = %mentioned_id,
                    "notifications: mention settings lookup failed; skipping mention"
                );
                continue;
            }
        };

        if !enabled {
            continue;
        }

        if let Err(error) = create_notification(
            state,
            mentioned_id,
            Some(actor_id),
            "mention",
            Some(video_id),
            Some(comment_id),
            None,
        )
        .await
        {
            warn!(
                error = %error,
                user_id = %mentioned_id,
                comment_id = %comment_id,
                "notifications: mention insert failed (primary action still succeeds)"
            );
        }
    }
}

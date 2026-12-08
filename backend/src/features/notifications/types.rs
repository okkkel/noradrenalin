//! DTOs of the notifications feature.

use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

/// Default page size of the notification list.
pub const DEFAULT_LIST_LIMIT: i64 = 20;
/// Hard upper bound of the notification list page size.
pub const MAX_LIST_LIMIT: i64 = 50;

/// Public profile of the user who triggered a notification.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct NotificationActor {
    pub id: String,
    pub display_name: String,
    pub username: Option<String>,
    pub avatar_url: Option<String>,
}

/// One notification as returned by `GET /api/notifications`.
///
/// `kind` is one of `like`, `comment`, `mention`, `follow`, `followRequest`,
/// `friendRequest`, `followAccepted`, `friendAccepted`, `system`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct NotificationDto {
    pub id: String,
    pub kind: String,
    /// `None` for system notifications and deleted actor accounts.
    pub actor: Option<NotificationActor>,
    pub video_id: Option<String>,
    pub comment_id: Option<String>,
    pub conversation_id: Option<String>,
    pub read: bool,
    pub created_at: String,
}

/// Response shape of `GET /api/notifications`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct NotificationListResponse {
    pub items: Vec<NotificationDto>,
    pub next_cursor: Option<String>,
}

/// Response shape of `GET /api/notifications/unread-count`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UnreadCountResponse {
    pub count: i64,
}

/// Query parameters of `GET /api/notifications`.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListNotificationsQuery {
    /// Opaque cursor returned as `nextCursor` by the previous page.
    pub cursor: Option<String>,
    /// Page size, clamped to `1..=50` (default 20).
    pub limit: Option<i64>,
}

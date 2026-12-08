/**
 * Notification DTOs of `GET /api/notifications` (frozen contract).
 *
 * The `kind` discriminator decides the row icon/copy and the click target.
 * `actor` is `null` for system notifications; the id fields are optional
 * depending on the kind (a `like` carries `videoId`, a message notification
 * carries `conversationId`, …).
 */

/** Known notification kinds (the backend may add more; unknown kinds fall back). */
export type NotificationKind =
  | 'like'
  | 'comment'
  | 'mention'
  | 'follow'
  | 'followRequest'
  | 'friendRequest'
  | 'followAccepted'
  | 'friendAccepted'
  | 'system';

/** Actor (the person who triggered the notification). */
export interface NotificationActor {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
}

/** One notification row. */
export interface NotificationDto {
  id: string;
  kind: NotificationKind;
  actor: NotificationActor | null;
  videoId: string | null;
  commentId: string | null;
  conversationId: string | null;
  read: boolean;
  /** ISO timestamp. */
  createdAt: string;
}

/** Response of `GET /api/notifications?cursor=&limit=`. */
export interface NotificationsPageResponse {
  items: NotificationDto[];
  nextCursor: string | null;
}

/** Response of `GET /api/notifications/unread-count`. */
export interface UnreadCountResponse {
  count: number;
}

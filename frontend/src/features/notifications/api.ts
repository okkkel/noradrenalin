/**
 * Notifications REST layer.
 *
 * All endpoints are JWT-protected and go through the shared `apiClient`
 * (automatic token refresh included). Helpers unwrap `ApiResult` and throw on
 * failure so callers can use plain try/catch.
 */

import { apiClient } from '../../core/api-client';
import type { NotificationsPageResponse, UnreadCountResponse } from './types';

/** Default page size of the notifications list. */
export const NOTIFICATIONS_PAGE_SIZE = 20;

function fail(message: string): never {
  throw new Error(message);
}

/** `GET /api/notifications?cursor=&limit=` — keyset-paginated list. */
export async function fetchNotifications(
  cursor?: string | null,
  limit = NOTIFICATIONS_PAGE_SIZE,
): Promise<NotificationsPageResponse> {
  const params = new URLSearchParams();
  if (cursor) params.set('cursor', cursor);
  if (limit > 0) params.set('limit', String(limit));
  const query = params.toString();
  const response = await apiClient.get<NotificationsPageResponse>(
    `/api/notifications${query ? `?${query}` : ''}`,
  );
  if (!response.ok) fail(response.error.message || 'Could not load notifications');
  return response.data;
}

/** `GET /api/notifications/unread-count` — unread total for the sidebar badge. */
export async function fetchUnreadCount(): Promise<number> {
  const response = await apiClient.get<UnreadCountResponse>('/api/notifications/unread-count');
  if (!response.ok) fail(response.error.message || 'Could not load the unread count');
  return response.data.count;
}

/** `POST /api/notifications/{id}/read` — marks one notification as read. */
export async function markNotificationRead(id: string): Promise<void> {
  const response = await apiClient.post<undefined>(
    `/api/notifications/${encodeURIComponent(id)}/read`,
    undefined,
  );
  if (!response.ok) fail(response.error.message || 'Could not mark the notification as read');
}

/** `POST /api/notifications/read-all` — marks every notification as read. */
export async function markAllNotificationsRead(): Promise<void> {
  const response = await apiClient.post<undefined>('/api/notifications/read-all', undefined);
  if (!response.ok) fail(response.error.message || 'Could not mark all notifications as read');
}

/**
 * Unread-notifications badge for the sidebar "Notifications" entry.
 *
 * Source of truth is `GET /api/notifications/unread-count`. Refresh triggers
 * mirror `features/chat/components/NavBadge.tsx` (no aggressive polling):
 * - on mount and on every route change (reading notifications elsewhere),
 * - when the window regains focus,
 * - a gentle 60 s interval as the offline fallback.
 *
 * Renders nothing while the count is zero; the pill styling is the shared
 * `.count-pill` (sage background, caption-xs).
 */

import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { fetchUnreadCount } from '../api';

export interface NotificationsBadgeProps {
  className?: string;
}

/** Fallback poll interval — deliberately gentle. */
const REFRESH_INTERVAL_MS = 60_000;

/** Caps the rendered number so the pill never grows unbounded. */
const MAX_DISPLAY = 99;

export function NotificationsBadge({ className = '' }: NotificationsBadgeProps) {
  const { t } = useTranslation();
  const location = useLocation();
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    try {
      setCount(await fetchUnreadCount());
    } catch (error) {
      // Keep the last known value; the badge must never break navigation.
      logger.debug('notifications: unread count refresh failed', error);
    }
  }, []);

  // Initial load and route changes, deferred to a microtask so the state
  // update does not run synchronously inside the effect body.
  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh, location.pathname]);

  useEffect(() => {
    const interval = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    const handleFocus = () => void refresh();
    window.addEventListener('focus', handleFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [refresh]);

  if (count <= 0) return null;

  const label = count > MAX_DISPLAY ? `${MAX_DISPLAY}+` : String(count);

  return (
    <span
      className={`count-pill ${className}`.trim()}
      aria-label={t('notifications.badge.unread')}
    >
      {label}
    </span>
  );
}

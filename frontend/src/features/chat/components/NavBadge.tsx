/**
 * Unread-messages badge for the sidebar "Messages" entry (wave 2, agent C1).
 *
 * Source of truth is `GET /api/chat/unread` (immune to client-side list
 * drift). Refresh triggers — no aggressive polling:
 * - on mount and on every route change (unread may have changed elsewhere),
 * - when the window regains focus,
 * - instantly through `UnreadContext` while `useChat` is mounted,
 * - a gentle 60 s interval as the offline fallback.
 *
 * Renders nothing while the total is zero; the pill styling matches the
 * previous hardcoded badge (sage background, caption-xs).
 */

import { useCallback, useEffect } from 'react';
import { useLocation } from 'react-router-dom';

import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { getUnreadCount } from '../api';
import { useUnread } from '../unreadContext';

export interface NavBadgeProps {
  className?: string;
}

/** Fallback poll interval — deliberately gentle (live events cover the rest). */
const REFRESH_INTERVAL_MS = 60_000;

/** Caps the rendered number so the pill never grows unbounded. */
const MAX_DISPLAY = 99;

export function NavBadge({ className = '' }: NavBadgeProps) {
  const { t } = useTranslation();
  const location = useLocation();
  // The context is the single source of truth: both the live chat socket and
  // the REST refresh below write into it.
  const { unreadTotal: total, setUnreadTotal } = useUnread();

  const refresh = useCallback(async () => {
    try {
      const { total: next } = await getUnreadCount();
      setUnreadTotal(next);
    } catch (error) {
      // Keep the last known value; the badge must never break navigation.
      logger.debug('chat: unread count refresh failed', error);
    }
  }, [setUnreadTotal]);

  // Initial load, route changes (e.g. leaving /messages after reading) and the
  // gentle fallback interval. Deferred to a microtask so the state update does
  // not run synchronously inside the effect body.
  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh, location.pathname]);

  useEffect(() => {
    const interval = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    const handleFocus = () => void refresh();
    window.addEventListener('focus', handleFocus);

    // Instant updates while the chat socket is live (messages page mounted).
    // (Driven by UnreadContext instead of the legacy event bus.)

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [refresh]);

  if (total <= 0) return null;

  const label = total > MAX_DISPLAY ? `${MAX_DISPLAY}+` : String(total);

  return (
    <span
      className={`count-pill ${className}`.trim()}
      aria-label={t('chat.badge.unread')}
    >
      {label}
    </span>
  );
}

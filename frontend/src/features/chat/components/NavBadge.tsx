/**
 * Unread-messages badge for the sidebar "Messages" entry (wave 2, agent C1).
 *
 * Source of truth is `GET /api/chat/unread` (immune to client-side list
 * drift). Refresh triggers — no aggressive polling:
 * - on mount and on every route change (unread may have changed elsewhere),
 * - when the window regains focus,
 * - instantly on the `swipe:chat-unread-changed` event emitted by `useChat`
 *   while the messages page is mounted,
 * - a gentle 60 s interval as the offline fallback.
 *
 * Renders nothing while the total is zero; the pill styling matches the
 * previous hardcoded badge (sage background, caption-xs).
 */

import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { getUnreadCount } from '../api';
import { useUnread } from '../unreadEvents';

export interface NavBadgeProps {
  className?: string;
}

/** Fallback poll interval — deliberately gentle (live events cover the rest). */
const REFRESH_INTERVAL_MS = 60_000;

/** Caps the rendered number so the pill never grows unbounded. */
const MAX_DISPLAY = 99;

export function NavBadge({ className = '' }: NavBadgeProps) {
  const { t } = useTranslation();
  const [total, setTotal] = useState(0);
  const location = useLocation();
  const { unreadTotal } = useUnread();

  // Sync live updates pushed through UnreadContext (replaces the event bus).
  useEffect(() => {
    setTotal(unreadTotal);
  }, [unreadTotal]);

  const refresh = useCallback(async () => {
    try {
      const { total: next } = await getUnreadCount();
      setTotal(next);
    } catch (error) {
      // Keep the last known value; the badge must never break navigation.
      logger.debug('chat: unread count refresh failed', error);
    }
  }, []);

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

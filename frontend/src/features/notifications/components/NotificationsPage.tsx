/**
 * Notifications page (`/notifications`).
 *
 * Lists the current user's notifications (keyset paginated), shows the unread
 * total in the header, supports "Mark all read" and per-row read-on-click.
 * A row navigates to the related video, conversation or the actor's profile
 * (see {@link notificationTarget}); system notifications have no target.
 *
 * States: skeleton while the first page loads, an empty state, an error state
 * with retry and a "Load more" button while `nextCursor` is set.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useTranslation, type I18nContextValue } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { Avatar, Badge, Button, Icon } from '../../../core/ui';
import { formatTimeAgo } from '../../../core/utils/format';
import {
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATIONS_PAGE_SIZE,
} from '../api';
import type { NotificationDto, NotificationKind } from '../types';

type Translate = I18nContextValue['t'];

/** Material Symbols icon per notification kind. */
const KIND_ICONS: Record<NotificationKind, string> = {
  like: 'favorite',
  comment: 'chat_bubble',
  mention: 'alternate_email',
  follow: 'person_add',
  followRequest: 'person_add',
  friendRequest: 'group_add',
  followAccepted: 'how_to_reg',
  friendAccepted: 'group',
  system: 'info',
};

/** Catalog keys of the row copy per notification kind. */
const KIND_LABEL_KEYS: Record<NotificationKind, string> = {
  like: 'notifications.kind.like',
  comment: 'notifications.kind.comment',
  mention: 'notifications.kind.mention',
  follow: 'notifications.kind.follow',
  followRequest: 'notifications.kind.follow_request',
  friendRequest: 'notifications.kind.friend_request',
  followAccepted: 'notifications.kind.follow_accepted',
  friendAccepted: 'notifications.kind.friend_accepted',
  system: 'notifications.kind.system',
};

function notificationIcon(kind: NotificationKind): string {
  return KIND_ICONS[kind] ?? 'notifications';
}

/** Builds the localized sentence for a row (actor name interpolated). */
function notificationLabel(item: NotificationDto, t: Translate): string {
  if (item.kind === 'system') return t('notifications.kind.system');
  const key = KIND_LABEL_KEYS[item.kind];
  if (!key || !item.actor) return t('notifications.kind.generic');
  return t(key, { name: item.actor.displayName });
}

/**
 * Resolves the click target of a notification:
 * video → `/video/:id`, conversation → `/messages/:id`, otherwise the actor's
 * profile. A comment without a video falls back to the profile as well.
 */
function notificationTarget(item: NotificationDto): string | null {
  if (item.videoId) return `/video/${item.videoId}`;
  if (item.conversationId) return `/messages/${item.conversationId}`;
  if (item.actor) return `/profile/${item.actor.id}`;
  return null;
}

/** Appends a page without duplicating notifications that are already loaded. */
function mergeUnique(previous: NotificationDto[], next: NotificationDto[]): NotificationDto[] {
  const known = new Set(previous.map((item) => item.id));
  return [...previous, ...next.filter((item) => !known.has(item.id))];
}

/** Quiet skeleton rows while the first page loads (`.skeleton` system). */
function NotificationsSkeleton({ label }: { label: string }) {
  return (
    <>
      <div className="flex flex-col gap-2" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <div
            key={index}
            className="flex items-start gap-3 rounded-xl border border-hairline bg-surface-low p-3"
          >
            <div className="skeleton skeleton--circle h-10 w-10 flex-shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="skeleton skeleton--text w-2/3" />
              <div className="skeleton skeleton--text w-24" />
            </div>
          </div>
        ))}
      </div>
      <p className="sr-only" role="status">
        {label}
      </p>
    </>
  );
}

export function NotificationsPage() {
  const { t, tp } = useTranslation();
  const navigate = useNavigate();

  const [items, setItems] = useState<NotificationDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  // Latest translator for fallback copy; the ref keeps the load callbacks
  // stable so a language switch does not refetch the list.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchNotifications(null, NOTIFICATIONS_PAGE_SIZE);
      setItems(page.items);
      setNextCursor(page.nextCursor);
    } catch (reason) {
      setError(tRef.current('notifications.error.load'));
      logger.warn('[Swipe] NotificationsPage', 'Failed to load notifications', reason);
    } finally {
      setLoading(false);
    }
  }, []);

  // Deferred to a microtask so the synchronous setState in `load` does not
  // run directly inside the effect body.
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const loadMore = useCallback(async (): Promise<void> => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const page = await fetchNotifications(nextCursor, NOTIFICATIONS_PAGE_SIZE);
      setItems((previous) => mergeUnique(previous, page.items));
      setNextCursor(page.nextCursor);
    } catch (reason) {
      setLoadMoreError(tRef.current('notifications.error.load_more'));
      logger.warn('[Swipe] NotificationsPage', 'Failed to load more notifications', reason);
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore]);

  const handleMarkAllRead = useCallback(async (): Promise<void> => {
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      setItems((previous) =>
        previous.map((item) => (item.read ? item : { ...item, read: true })),
      );
    } catch (reason) {
      logger.warn('[Swipe] NotificationsPage', 'Failed to mark all as read', reason);
    } finally {
      setMarkingAll(false);
    }
  }, []);

  const handleOpen = useCallback(
    (item: NotificationDto): void => {
      if (!item.read) {
        setItems((previous) =>
          previous.map((row) => (row.id === item.id ? { ...row, read: true } : row)),
        );
        void markNotificationRead(item.id).catch((reason) => {
          logger.debug('notifications: marking as read failed', reason);
        });
      }
      const target = notificationTarget(item);
      if (target) navigate(target);
    },
    [navigate],
  );

  const unreadCount = items.reduce((total, item) => (item.read ? total : total + 1), 0);

  return (
    <div className="w-full max-w-page mx-auto px-4 md:px-10 py-6 md:py-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-heading-lg text-text-primary">{t('notifications.title')}</h1>
          {unreadCount > 0 && (
            <Badge variant="primary" size="sm">
              {tp('notifications.unread.count', unreadCount)}
            </Badge>
          )}
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={unreadCount === 0}
          loading={markingAll}
          onClick={() => void handleMarkAllRead()}
        >
          {t('notifications.action.mark_all_read')}
        </Button>
      </header>

      {loading && <NotificationsSkeleton label={t('notifications.loading')} />}

      {!loading && error && (
        <div className="empty-state" role="alert">
          <p>{error}</p>
          <Button variant="secondary" onClick={() => void load()}>
            {t('common.try_again')}
          </Button>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="empty-state">
          <Icon name="notifications_none" size={40} className="text-text-muted" />
          <div>
            <p className="text-heading-sm text-text-primary">{t('notifications.empty.title')}</p>
            <p className="mt-1 max-w-modal-sm text-body-sm text-text-secondary">
              {t('notifications.empty.hint')}
            </p>
          </div>
        </div>
      )}

      {!loading && !error && items.length > 0 && (
        <>
          <ul className="flex flex-col gap-2" aria-label={t('notifications.list.a11y')}>
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => handleOpen(item)}
                  className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                    item.read
                      ? 'border-hairline bg-surface-low hover:bg-surface-hover'
                      : 'border-primary/30 bg-primary-muted hover:bg-primary-muted-hover'
                  }`}
                >
                  <span className="relative flex-shrink-0">
                    {item.actor ? (
                      <Avatar
                        src={item.actor.avatarUrl}
                        name={item.actor.displayName}
                        size="md"
                      />
                    ) : (
                      <span
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-high text-text-secondary"
                        aria-hidden="true"
                      >
                        <Icon name="notifications" />
                      </span>
                    )}
                    <span
                      className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-surface-low text-primary"
                      aria-hidden="true"
                    >
                      <Icon
                        name={notificationIcon(item.kind)}
                        size={14}
                        filled={item.kind === 'like'}
                      />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-sm text-text-primary">
                      {notificationLabel(item, t)}
                    </span>
                    <span className="mt-0.5 block text-caption-sm text-text-secondary">
                      {formatTimeAgo(item.createdAt)}
                    </span>
                  </span>
                  {!item.read && (
                    <span
                      className="mt-1.5 h-2 w-2 flex-shrink-0 rounded-full bg-primary"
                      aria-hidden="true"
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>

          {loadMoreError && (
            <p className="mt-4 text-center text-caption-md text-error" role="alert">
              {loadMoreError}
            </p>
          )}

          {nextCursor && (
            <div className="mt-6 flex justify-center">
              <Button variant="outline" loading={loadingMore} onClick={() => void loadMore()}>
                {loadingMore
                  ? t('notifications.action.loading_more')
                  : t('notifications.action.load_more')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Message thread of the messages page.
 *
 * Renders day separators (`TODAY`, `YESTERDAY`, date), raised-surface bubbles
 * (own right, peer left) with sent → delivered → read check marks (sage when
 * read), video messages as tappable cards linking to `/video/:id` and an
 * auto-scroll that follows new messages while the user stays near the bottom.
 * Scrolling to the top loads older pages through the existing cursor.
 */

import { useCallback, useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

import { isEnvelope } from '../../../core/crypto/e2e';
import { useTranslation } from '../../../core/i18n';
import { Icon } from '../../../core/ui';
import { dayKey, formatClock, formatDayLabel } from '../chatFormat';
import { receiptTicks, type ReceiptTicks } from '../chatState';
import type { MessageDto } from '../types';

export interface MessageThreadProps {
  messages: MessageDto[];
  peerName: string;
  selfUserId: string;
  loading: boolean;
  /** True while an older history page is being fetched. */
  loadingOlder: boolean;
  nextCursor: string | null;
  onLoadOlder: () => void;
  /**
   * Decrypted plaintext of `enc:v1:` bodies keyed by message id (`null` =
   * locked on this device; missing = still being decrypted).
   */
  decryptedBodies: ReadonlyMap<string, string | null>;
}

/** Distance from the bottom (px) that still counts as "following the thread". */
const NEAR_BOTTOM_PX = 120;
/** Distance from the top (px) that triggers loading older messages. */
const LOAD_OLDER_PX = 48;

/** Check-mark icons for own messages (sage when read). */
function Ticks({ ticks }: { ticks: ReceiptTicks }) {
  const { t } = useTranslation();
  if (ticks === 'sent') {
    return <Icon name="check" size={14} className="opacity-60" ariaLabel={t('chat.thread.receipt.sent')} />;
  }
  if (ticks === 'delivered') {
    return <Icon name="done_all" size={14} className="opacity-70" ariaLabel={t('chat.thread.receipt.delivered')} />;
  }
  return <Icon name="done_all" size={14} className="text-sage" ariaLabel={t('chat.thread.receipt.read')} />;
}

/** Raised card for a video message; the whole card opens the video. */
function VideoCard({ message }: { message: MessageDto }) {
  const { t } = useTranslation();
  if (message.kind !== 'video' || !message.video) return null;
  const { video } = message;

  return (
    <Link
      to={`/video/${video.id}`}
      className="group relative mb-1 block w-56 overflow-hidden rounded-lg border border-hairline bg-surface-low transition-colors hover:border-hairline-strong"
      aria-label={t('chat.thread.video_aria', { title: video.title })}
    >
      <span className="relative block">
        {video.thumbnailUrl ? (
          <img
            src={video.thumbnailUrl}
            alt=""
            className="aspect-video w-full object-cover"
          />
        ) : (
          <span className="flex aspect-video w-full items-center justify-center bg-video-bg">
            <Icon name="movie" size={28} className="text-text-muted" />
          </span>
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-90 transition-opacity group-hover:opacity-100">
          <Icon name="play_circle" size={36} filled className="text-white/90" />
        </span>
      </span>
      <span className="block truncate px-2 py-1.5 text-caption-md font-medium text-text-primary">
        {video.title}
      </span>
    </Link>
  );
}

export function MessageThread({
  messages,
  peerName,
  selfUserId,
  loading,
  loadingOlder,
  nextCursor,
  onLoadOlder,
  decryptedBodies,
}: MessageThreadProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  // Distance from the bottom measured right before an older page is loaded, so
  // the viewport stays anchored on the same message afterwards.
  const olderAnchorRef = useRef<number | null>(null);
  // Plain ref (never read during render): forced follow-to-bottom after the
  // thread was (re)opened or the conversation switched.
  const jumpToBottomRef = useRef(true);

  const requestOlder = useCallback(() => {
    const element = scrollRef.current;
    if (!element || !nextCursor || loadingOlder || olderAnchorRef.current !== null) return;
    olderAnchorRef.current = element.scrollHeight - element.scrollTop;
    onLoadOlder();
  }, [nextCursor, loadingOlder, onLoadOlder]);

  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
    nearBottomRef.current = distanceFromBottom < NEAR_BOTTOM_PX;
    if (element.scrollTop < LOAD_OLDER_PX) requestOlder();
  }, [requestOlder]);

  // Keep the reading position on older-page loads; follow new messages only
  // while the user stays near the bottom (or when the thread was just opened).
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    if (olderAnchorRef.current !== null) {
      const anchor = olderAnchorRef.current;
      olderAnchorRef.current = null;
      element.scrollTop = element.scrollHeight - anchor;
      return;
    }

    if (jumpToBottomRef.current || nearBottomRef.current) {
      element.scrollTop = element.scrollHeight;
      jumpToBottomRef.current = false;
    }
  }, [messages]);

  // Opening another conversation (messages reset to an empty array) jumps to
  // the bottom again once the history arrives.
  useLayoutEffect(() => {
    if (messages.length === 0) {
      jumpToBottomRef.current = true;
      nearBottomRef.current = true;
      olderAnchorRef.current = null;
    }
  }, [messages.length]);

  if (loading) {
    return (
      <div
        className="flex flex-1 items-center justify-center text-body-sm text-text-secondary"
        role="status"
      >
        {t('chat.thread.loading')}
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-y-auto px-4 py-4"
      onScroll={handleScroll}
      data-testid="message-thread-scroll"
    >
      {loadingOlder && (
        <p className="mb-3 text-center text-caption-md text-text-muted" role="status">
          {t('chat.thread.loading_older')}
        </p>
      )}

      {!loadingOlder && nextCursor && (
        <div className="mb-3 flex justify-center">
          <button
            type="button"
            onClick={requestOlder}
            className="rounded-lg px-3 py-1.5 text-caption-md text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
          >
            {t('chat.thread.load_older')}
          </button>
        </div>
      )}

      {messages.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <Icon name="forum" size={36} className="text-text-muted" />
          <p className="text-body-sm text-text-primary">
            {t('chat.thread.empty.title', { peer: peerName })}
          </p>
          <p className="max-w-modal-sm text-caption-md text-text-secondary">
            {t('chat.thread.empty.hint')}
          </p>
        </div>
      )}

      <ul className="space-y-1.5">
        {messages.map((message, index) => {
          const own = message.senderId === selfUserId;
          const ticks = receiptTicks(message, selfUserId);
          const encrypted = isEnvelope(message.body);
          const decrypted = encrypted ? decryptedBodies.get(message.id) : undefined;
          const previous = index > 0 ? messages[index - 1] : null;
          const showDaySeparator =
            previous === null || dayKey(previous.createdAt) !== dayKey(message.createdAt);

          return (
            <li key={message.id}>
              {showDaySeparator && (
                <div className="my-4 flex items-center gap-3" role="separator">
                  <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
                  <span className="text-caption-xs font-medium tracking-widest text-text-muted">
                    {formatDayLabel(message.createdAt, t)}
                  </span>
                  <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
                </div>
              )}
              <div className={`flex ${own ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[75%] rounded-xl border px-3.5 py-2 ${
                    own
                      ? 'border-primary/25 bg-primary-muted text-text-primary'
                      : 'border-hairline bg-surface-raised text-text-primary'
                  }`}
                >
                  <VideoCard message={message} />
                  {encrypted ? (
                    typeof decrypted === 'string' ? (
                      <p className="whitespace-pre-wrap break-words text-body-sm">{decrypted}</p>
                    ) : (
                      <p className="flex items-center gap-1.5 text-body-sm italic text-text-secondary">
                        <Icon name="lock" size={14} className="flex-shrink-0" />
                        {decrypted === null
                          ? t('chat.thread.locked')
                          : t('chat.thread.decrypting')}
                      </p>
                    )
                  ) : (
                    message.body && (
                      <p className="whitespace-pre-wrap break-words text-body-sm">{message.body}</p>
                    )
                  )}
                  <div className="mt-1 flex items-center justify-end gap-1 text-text-secondary">
                    {encrypted && typeof decrypted === 'string' && (
                      <Icon
                        name="lock"
                        size={12}
                        className="text-sage"
                        ariaLabel={t('chat.thread.encrypted_aria')}
                      />
                    )}
                    <span className="text-caption-xs">{formatClock(message.createdAt)}</span>
                    {ticks && <Ticks ticks={ticks} />}
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

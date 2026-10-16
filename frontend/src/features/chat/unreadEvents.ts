/**
 * Cross-component unread-count signal.
 *
 * The NavBadge lives in the sidebar and the chat socket lives in
 * `useChat` (messages page). A small DOM event keeps the badge in sync with
 * live chat activity without a second WebSocket or aggressive polling:
 * `useChat` emits the aggregated total whenever its conversation list changes;
 * NavBadge listens and updates instantly (plus fetch on route change/focus as
 * the decoupled fallback).
 */

export const CHAT_UNREAD_EVENT = 'swipe:chat-unread-changed';

/** Payload of {@link CHAT_UNREAD_EVENT}. */
export interface ChatUnreadDetail {
  total: number;
}

/** Emits the latest aggregated unread total (no-op outside the browser). */
export function emitChatUnread(total: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ChatUnreadDetail>(CHAT_UNREAD_EVENT, { detail: { total } }));
}

/** Subscribes to unread-total updates; returns the unsubscribe function. */
export function onChatUnread(listener: (total: number) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handler = (event: Event) => {
    const detail = (event as CustomEvent<ChatUnreadDetail>).detail;
    if (detail && typeof detail.total === 'number') {
      listener(detail.total);
    }
  };

  window.addEventListener(CHAT_UNREAD_EVENT, handler);
  return () => window.removeEventListener(CHAT_UNREAD_EVENT, handler);
}

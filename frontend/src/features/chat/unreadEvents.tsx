/**
 * Cross-component unread-count signal.
 *
 * Previously a DOM `CustomEvent` singleton; now backed by `UnreadContext` so
 * the sidebar badge follows live chat activity through React state instead of
 * a module-level event bus. The legacy `emitChatUnread` / `onChatUnread`
 * helpers are retained as thin shims over the context for callers that cannot
 * reach a provider (and for backwards compatibility with existing tests).
 */

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export const CHAT_UNREAD_EVENT = 'swipe:chat-unread-changed';

/** Payload of {@link CHAT_UNREAD_EVENT}. */
export interface ChatUnreadDetail {
  total: number;
}

interface UnreadContextValue {
  /** Current live unread total pushed by `useChat`. */
  unreadTotal: number;
  /** Alias for {@link unreadTotal}. */
  total: number;
  /** Updates the live unread total. */
  setUnreadTotal: (total: number) => void;
  /** Alias for {@link setUnreadTotal}. */
  setTotal: (total: number) => void;
}

const UnreadContext = createContext<UnreadContextValue>({
  unreadTotal: 0,
  total: 0,
  setUnreadTotal: () => {},
  setTotal: () => {},
});

export { UnreadContext };

/**
 * Provider exposing the live chat unread total to the sidebar badge.
 */
export function UnreadProvider({ children }: { children: ReactNode }) {
  const [total, setTotalState] = useState(0);
  const setUnreadTotal = useCallback((next: number) => {
    setTotalState(next);
  }, []);

  const value = useMemo<UnreadContextValue>(
    () => ({
      unreadTotal: total,
      total,
      setUnreadTotal,
      setTotal: setUnreadTotal,
    }),
    [total, setUnreadTotal],
  );

  return <UnreadContext.Provider value={value}>{children}</UnreadContext.Provider>;
}

/** Hook for accessing the unread context. */
export function useUnread(): UnreadContextValue {
  return useContext(UnreadContext);
}

/** Alias matching the `useXContext` naming convention. */
export function useUnreadContext(): UnreadContextValue {
  return useContext(UnreadContext);
}

/** Alias some consumers may expect. */
export function useChatUnread(): UnreadContextValue {
  return useContext(UnreadContext);
}

/**
 * Legacy shim: emits the latest aggregated unread total. When a provider is
 * mounted this is a no-op because `useChat` updates the context directly; the
 * window event is still dispatched for non-React / legacy listeners.
 */
export function emitChatUnread(total: number): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ChatUnreadDetail>(CHAT_UNREAD_EVENT, { detail: { total } }));
}

/** Legacy shim: subscribes to unread-total updates. */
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
/**
 * Shared unread-messages context.
 *
 * Kept separate from the provider component so React Fast Refresh can reload
 * the provider without invalidating the hook consumers.
 */

import { createContext, useContext } from 'react';

export interface UnreadContextValue {
  /** Current live unread total. */
  unreadTotal: number;
  /** Updates the live unread total. */
  setUnreadTotal: (total: number) => void;
}

export const UnreadContext = createContext<UnreadContextValue | null>(null);

/** Accesses the unread context; must be used below an `UnreadProvider`. */
export function useUnread(): UnreadContextValue {
  const value = useContext(UnreadContext);
  if (!value) {
    throw new Error('useUnread must be used within an UnreadProvider');
  }
  return value;
}

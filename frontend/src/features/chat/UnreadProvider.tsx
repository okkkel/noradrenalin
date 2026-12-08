import { useCallback, useMemo, useState, type ReactNode } from 'react';

import { UnreadContext, type UnreadContextValue } from './unreadContext';

/** Exposes the live chat unread total to the sidebar badge and chat pages. */
export function UnreadProvider({ children }: { children: ReactNode }) {
  const [unreadTotal, setUnreadTotalState] = useState(0);
  const setUnreadTotal = useCallback((next: number) => {
    setUnreadTotalState(next);
  }, []);

  const value = useMemo<UnreadContextValue>(
    () => ({ unreadTotal, setUnreadTotal }),
    [unreadTotal, setUnreadTotal],
  );

  return <UnreadContext.Provider value={value}>{children}</UnreadContext.Provider>;
}

import { createContext, useContext, useCallback, useMemo, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

/* eslint-disable react-refresh/only-export-components */

/** The two ranked feed routes. */
export type FeedTab = 'following' | 'foryou';

interface NavigationContextValue {
  /** Navigates to a feed tab (push navigation, browser back stays correct). */
  navigateToFeed: (tab: FeedTab) => void;
  /** Navigates to a sidebar route. */
  navigateToSidebar: (route: string) => void;
}

const NavigationContext = createContext<NavigationContextValue | null>(null);

/** Path of a feed tab. */
export function feedTabPath(tab: FeedTab): string {
  return tab === 'following' ? '/following' : '/for-you';
}

/**
 * Wave-2 navigation context: the router location is the single source of
 * truth. No mirrored `activeFeedTab`/`activeSidebarRoute` state exists anymore,
 * so back/forward navigation can never desynchronise tabs or sidebar.
 *
 * The helpers are plain push navigations (no `replace`), so the browser back
 * button returns to the previous tab.
 */
export function NavigationProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();

  const navigateToFeed = useCallback(
    (tab: FeedTab) => {
      navigate(feedTabPath(tab));
    },
    [navigate],
  );

  const navigateToSidebar = useCallback(
    (route: string) => {
      navigate(route);
    },
    [navigate],
  );

  const value = useMemo<NavigationContextValue>(
    () => ({ navigateToFeed, navigateToSidebar }),
    [navigateToFeed, navigateToSidebar],
  );

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export function useNavigation() {
  const context = useContext(NavigationContext);
  if (!context) {
    throw new Error('useNavigation must be used within a NavigationProvider');
  }
  return context;
}

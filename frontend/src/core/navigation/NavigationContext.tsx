import { createContext, useContext, useState, useCallback, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/* eslint-disable react-refresh/only-export-components */

type FeedTab = 'following' | 'foryou';

interface NavigationContextValue {
  // Feed tab state
  activeFeedTab: FeedTab;
  setActiveFeedTab: (tab: FeedTab) => void;
  
  // Sidebar navigation
  activeSidebarRoute: string;
  setActiveSidebarRoute: (route: string) => void;
  
  // Navigation helpers
  navigateToFeed: (tab: FeedTab) => void;
  navigateToSidebar: (route: string) => void;
}

const NavigationContext = createContext<NavigationContextValue | null>(null);

export function NavigationProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  
  // Derive initial active feed tab from URL
  const getInitialFeedTab = (): FeedTab => {
    if (location.pathname === '/following') return 'following';
    return 'foryou';
  };
  
  const getInitialSidebarRoute = (): string => {
    return location.pathname || '/for-you';
  };
  
  const [activeFeedTab, setActiveFeedTabState] = useState<FeedTab>(getInitialFeedTab);
  const [activeSidebarRoute, setActiveSidebarRouteState] = useState<string>(getInitialSidebarRoute);
  
  // Update feed tab and sync URL
  const setActiveFeedTab = useCallback((tab: FeedTab) => {
    setActiveFeedTabState(tab);
    const path = tab === 'following' ? '/following' : '/for-you';
    if (location.pathname !== path) {
      navigate(path, { replace: true });
    }
  }, [location.pathname, navigate]);
  
  // Update sidebar route and sync URL
  const setActiveSidebarRoute = useCallback((route: string) => {
    setActiveSidebarRouteState(route);
    if (location.pathname !== route) {
      navigate(route, { replace: true });
    }
  }, [location.pathname, navigate]);
  
  // Navigate to feed tab (used by both sidebar and topbar)
  const navigateToFeed = useCallback((tab: FeedTab) => {
    setActiveFeedTab(tab);
  }, [setActiveFeedTab]);
  
  // Navigate to sidebar route (used by both sidebar and topbar)
  const navigateToSidebar = useCallback((route: string) => {
    setActiveSidebarRoute(route);
  }, [setActiveSidebarRoute]);
  
  // Sync with URL changes (e.g., browser back/forward)
  // This runs after navigation to keep state in sync
  // We don't use useEffect here to avoid loops - instead components should use navigate functions
  
  const value: NavigationContextValue = {
    activeFeedTab,
    setActiveFeedTab,
    activeSidebarRoute,
    setActiveSidebarRoute,
    navigateToFeed,
    navigateToSidebar,
  };
  
  return (
    <NavigationContext.Provider value={value}>
      {children}
    </NavigationContext.Provider>
  );
}

export function useNavigation() {
  const context = useContext(NavigationContext);
  if (!context) {
    throw new Error('useNavigation must be used within a NavigationProvider');
  }
  return context;
}
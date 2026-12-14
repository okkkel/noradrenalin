import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './core/auth/context/AuthContext';
import { LoginScreen } from './core/auth/components/LoginScreen';
import { MobileNav } from './core/layout/MobileNav';
import { Sidebar } from './core/layout/Sidebar';
import { TopBar } from './core/layout/TopBar';
import { ToastHost } from './core/ui';
import { ErrorBoundary } from './core/ui/ErrorBoundary';
import { NavigationProvider } from './core/navigation/NavigationContext';
import { VisitTracker } from './core/analytics/VisitTracker';
import { routes } from './constants/routes';
import { UnreadProvider } from './features/chat/UnreadProvider';
import { PlaybackSettingsProvider } from './core/playback/PlaybackSettingsContext';
import { useTranslation } from './core/i18n';

const UploadPage = lazy(() => import('./pages/UploadPage').then((m) => ({ default: m.UploadPage })));
const FeedPage = lazy(() => import('./pages/FeedPage').then((m) => ({ default: m.FeedPage })));
const DiscoverPage = lazy(() => import('./pages/DiscoverPage').then((m) => ({ default: m.DiscoverPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const FriendsPage = lazy(() => import('./pages/FriendsPage').then((m) => ({ default: m.FriendsPage })));
const MessagesPage = lazy(() => import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const VideoDetailPage = lazy(() => import('./pages/VideoDetailPage').then((m) => ({ default: m.VideoDetailPage })));
const LivePage = lazy(() => import('./pages/LivePage').then((m) => ({ default: m.LivePage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));

const titleKeys: Record<string, string> = {
  '/for-you': 'nav.for_you',
  '/following': 'nav.following',
  '/live': 'nav.live',
  '/discover': 'nav.discover',
  '/friends': 'nav.friends',
  '/messages': 'nav.messages',
  '/notifications': 'nav.notifications',
  '/settings': 'settings.title',
  '/upload': 'nav.upload',
  '/profile': 'profile.title',
  '/admin': 'admin.title',
};

/**
 * Resolves the top-bar title translation key for a pathname, including
 * dynamic routes (`/video/:id`, `/profile/:userId`, `/messages/:conversationId`).
 */
function resolveTitleKey(pathname: string): string {
  const exact = titleKeys[pathname];
  if (exact) return exact;
  if (pathname.startsWith('/video/')) return 'video.title';
  if (pathname.startsWith('/profile/')) return 'profile.title';
  if (pathname.startsWith('/messages/')) return 'nav.messages';
  return 'nav.for_you';
}

function AppShell() {
  const { isAuthenticated, currentUser } = useAuth();
  const { t } = useTranslation();
  const location = useLocation();
  const pageTitle = t(resolveTitleKey(location.pathname));
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);

  // Keep the browser tab title in sync with the routed page.
  useEffect(() => {
    document.title = `${pageTitle} · Noradrenalin`;
  }, [pageTitle]);

  // Close the mobile drawer on navigation and lock body scroll while open.
  // (The Sidebar observes the pathname itself; setState stays out of effects.)
  useEffect(() => {
    if (!mobileNavOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileNavOpen]);

  if (!isAuthenticated) return <LoginScreen />;
  if (!currentUser) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-surface text-body-md text-text-secondary">
        {t('app.loading_profile')}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-surface">
      <Sidebar mobileOpen={mobileNavOpen} onClose={closeMobileNav} />
      {mobileNavOpen && (
        <button
          aria-label={t('nav.close_menu')}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={closeMobileNav}
          type="button"
        />
      )}
      <TopBar
        menuOpen={mobileNavOpen}
        onMenuClick={() => setMobileNavOpen(true)}
        title={pageTitle}
      />
      <main className="ml-0 min-h-page pb-[calc(56px+env(safe-area-inset-bottom))] pt-topbar lg:ml-sidebar lg:pb-0">
        <Suspense
          fallback={
            <div className="flex min-h-page items-center justify-center text-body-md text-text-secondary">
              Loading…
            </div>
          }
        >
          <Routes>
            <Route element={<FeedPage />} path={routes.forYou} />
            <Route element={<FeedPage />} path={routes.following} />
            <Route element={<DiscoverPage />} path={routes.discover} />
            <Route element={<UploadPage />} path={routes.upload} />
            <Route element={<ProfilePage />} path={routes.profile} />
            <Route element={<ProfilePage />} path={`${routes.profile}/:userId`} />
            <Route element={<FriendsPage />} path={routes.friends} />
            <Route element={<MessagesPage />} path={routes.messages} />
            <Route element={<MessagesPage />} path={`${routes.messages}/:conversationId`} />
            <Route element={<VideoDetailPage />} path="/video/:id" />
            <Route element={<LivePage />} path={routes.live} />
            <Route element={<NotificationsPage />} path={routes.notifications} />
            <Route element={<SettingsPage />} path={routes.settings} />
            <Route element={<AdminPage />} path={routes.admin} />
            <Route element={<Navigate replace to={routes.home} />} path="*" />
          </Routes>
        </Suspense>
      </main>
      <MobileNav />
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <UnreadProvider>
          <PlaybackSettingsProvider>
            <BrowserRouter>
              <NavigationProvider>
                <VisitTracker />
                <AppShell />
              </NavigationProvider>
            </BrowserRouter>
            {/* Toast viewport: one instance for the whole app (login included). */}
            <ToastHost />
          </PlaybackSettingsProvider>
        </UnreadProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

export default App;

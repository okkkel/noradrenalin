import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useState } from 'react';
import { AuthProvider, useAuth } from './core/auth/context/AuthContext';
import { GoogleLoginButton } from './core/auth/components/GoogleLoginButton';
import { AdminLoginForm } from './core/auth/components/AdminLoginForm';
import { Sidebar } from './core/layout/Sidebar';
import { TopBar } from './core/layout/TopBar';
import { ToastHost } from './core/ui';
import { MockPage } from './components/MockPage';
import { UploadPage } from './pages/UploadPage';
import { FeedPage } from './pages/FeedPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { ProfilePage } from './pages/ProfilePage';
import { SettingsPage } from './pages/SettingsPage';
import { FriendsPage } from './pages/FriendsPage';
import { MessagesPage } from './pages/MessagesPage';
import { VideoDetailPage } from './pages/VideoDetailPage';
import { NavigationProvider } from './core/navigation/NavigationContext';
import { UnreadProvider } from './features/chat/unreadEvents';
import { PlaybackSettingsProvider } from './core/playback/PlaybackSettingsContext';
import { config } from './config';
import { useTranslation } from './core/i18n';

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

function LoginScreen() {
  const { t } = useTranslation();
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const adminLoginEnabled = config.features.enableAdminLogin;
  const useAdminForm = adminLoginEnabled && showAdminLogin;
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-6">
      <section className="flex w-full max-w-modal-sm flex-col items-center gap-3 rounded-2xl border border-border-subtle bg-surface-low p-8 text-center shadow-glass">
        <span className="font-serif text-display-md font-medium text-primary">swipe</span>
        <h1 className="text-heading-md text-text-primary">{t('auth.login.title')}</h1>
        <p className="text-body-sm text-text-secondary">
          {adminLoginEnabled ? t('auth.login.hint_admin') : t('auth.login.hint_google')}
        </p>
        <div className="mt-2 flex w-full justify-center">
          {useAdminForm ? <AdminLoginForm /> : <GoogleLoginButton />}
        </div>
        {adminLoginEnabled && (
          <button
            className="text-caption-md text-text-secondary transition-colors hover:text-primary"
            onClick={() => setShowAdminLogin((value) => !value)}
            type="button"
          >
            {showAdminLogin ? t('auth.login.use_google') : t('auth.login.use_admin')}
          </button>
        )}
      </section>
    </main>
  );
}

function AppShell() {
  const { isAuthenticated, currentUser } = useAuth();
  const { t } = useTranslation();
  const location = useLocation();

  if (!isAuthenticated) return <LoginScreen />;
  if (!currentUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface text-body-md text-text-secondary">
        {t('app.loading_profile')}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface">
      <Sidebar />
      <TopBar title={t(resolveTitleKey(location.pathname))} />
      <main className="ml-sidebar pt-topbar min-h-page">
        <Routes>
          <Route element={<FeedPage />} path="/for-you" />
          <Route element={<FeedPage />} path="/following" />
          <Route element={<DiscoverPage />} path="/discover" />
          <Route element={<UploadPage />} path="/upload" />
          <Route element={<ProfilePage />} path="/profile" />
          <Route element={<ProfilePage />} path="/profile/:userId" />
          <Route element={<FriendsPage />} path="/friends" />
          <Route element={<MessagesPage />} path="/messages" />
          <Route element={<MessagesPage />} path="/messages/:conversationId" />
          <Route element={<VideoDetailPage />} path="/video/:id" />
          <Route element={<MockPage title={t('nav.live')} />} path="/live" />
          <Route element={<MockPage title={t('nav.notifications')} />} path="/notifications" />
          <Route element={<SettingsPage />} path="/settings" />
          <Route element={<Navigate replace to="/for-you" />} path="*" />
        </Routes>
      </main>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <UnreadProvider>
        <PlaybackSettingsProvider>
          <BrowserRouter>
            <NavigationProvider>
              <AppShell />
            </NavigationProvider>
          </BrowserRouter>
          {/* Toast viewport: one instance for the whole app (login included). */}
          <ToastHost />
        </PlaybackSettingsProvider>
      </UnreadProvider>
    </AuthProvider>
  );
}

export default App;

import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useState } from 'react';
import { AuthProvider, useAuth } from './features/auth/context/AuthContext';
import { GoogleLoginButton } from './features/auth/components/GoogleLoginButton';
import { AdminLoginForm } from './features/auth/components/AdminLoginForm';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { MockPage } from './components/MockPage';
import { UploadPage } from './pages/UploadPage';
import { ForYouPage } from './pages/ForYouPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { ProfilePage } from './pages/ProfilePage';
import { SettingsPage } from './pages/SettingsPage';
import { NavigationProvider } from './context/NavigationContext';

const titles: Record<string, string> = {
  '/for-you': 'For You',
  '/following': 'Following',
  '/live': 'Live',
  '/discover': 'Discover',
  '/friends': 'Friends',
  '/messages': 'Messages',
  '/notifications': 'Notifications',
  '/settings': 'Settings',
  '/upload': 'Upload',
};

function LoginScreen() {
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-6">
      <section className="flex w-full max-w-modal-sm flex-col items-center gap-3 rounded-2xl border border-border-subtle bg-surface-low p-8 text-center shadow-glass">
        <span className="font-serif text-display-md font-medium text-primary">swipe</span>
        <h1 className="text-heading-md text-text-primary">Sign in to continue</h1>
        <p className="text-body-sm text-text-secondary">
          Sign in with Google or use the configured development admin account.
        </p>
        <div className="mt-2 flex w-full justify-center">
          {showAdminLogin ? <AdminLoginForm /> : <GoogleLoginButton />}
        </div>
        <button
          className="text-caption-md text-text-secondary transition-colors hover:text-primary"
          onClick={() => setShowAdminLogin((value) => !value)}
          type="button"
        >
          {showAdminLogin ? 'Use Google login' : 'Use development admin login'}
        </button>
      </section>
    </main>
  );
}

function AppShell() {
  const { isAuthenticated, logout, currentUser } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) return <LoginScreen />;
  if (!currentUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface text-body-md text-text-secondary">
        Loading profile…
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surface">
      <Sidebar onLogout={logout} user={currentUser} />
      <TopBar title={titles[location.pathname] ?? 'For You'} user={currentUser} />
      <main className="ml-sidebar pt-topbar min-h-page">
        <Routes>
          <Route element={<ForYouPage />} path="/for-you" />
          <Route element={<ForYouPage />} path="/following" />
          <Route element={<DiscoverPage />} path="/discover" />
          <Route element={<UploadPage />} path="/upload" />
          <Route element={<ProfilePage />} path="/profile" />
          <Route element={<ProfilePage />} path="/profile/:userId" />
          <Route element={<SettingsPage />} path="/settings" />
          {Object.entries(titles).filter(([path]) => !['/upload', '/for-you', '/following', '/discover', '/settings'].includes(path)).map(([path, title]) => (
            <Route element={<MockPage title={title} />} key={path} path={path} />
          ))}
          <Route element={<Navigate replace to="/for-you" />} path="*" />
        </Routes>
      </main>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <NavigationProvider>
        <BrowserRouter>
          <AppShell />
        </BrowserRouter>
      </NavigationProvider>
    </AuthProvider>
  );
}

export default App;

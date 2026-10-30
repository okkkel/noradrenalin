/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getAccessToken, refreshAccessToken, setAccessToken, setAuthFailureHandler } from '../../api-client';
import { authApi } from '../api/authApi';
import { usersApi } from '../../api/users';
import { logger } from '../../logger';
import type {
  AdminLoginRequest,
  AuthState,
  GoogleLoginRequest,
  UserProfile,
} from '../types/auth.types';

interface AuthContextValue extends AuthState {
  loginWithAdmin(request: AdminLoginRequest): ReturnType<typeof authApi.loginWithAdmin>;
  loginWithGoogle(request: GoogleLoginRequest): ReturnType<typeof authApi.loginWithGoogle>;
  logout(): void;
  /**
   * Re-fetches `/api/users/me` and updates `currentUser`; used after profile
   * edits so the top-bar chip reflects the server state without a reload.
   */
  refreshCurrentUser(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [accessToken, setToken] = useState<string | null>(() => getAccessToken());
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const isMountedRef = useRef(true);
  const lastTokenRef = useRef<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    // Drop the in-memory session when the API client can no longer refresh
    // (expired/revoked cookie). Keeps AuthContext in sync with api-client.
    setAuthFailureHandler(() => {
      if (!isMountedRef.current) return;
      setToken(null);
      setCurrentUser(null);
    });
    return () => {
      isMountedRef.current = false;
      setAuthFailureHandler(null);
    };
  }, []);

  // Silent refresh on mount: access token lives in memory only, so on a fresh
  // load (or reload) we attempt to restore the session from the HttpOnly
  // refresh cookie before giving up.
  useEffect(() => {
    let cancelled = false;
    const restoreSession = async () => {
      if (getAccessToken()) return;
      const ok = await refreshAccessToken();
      if (!cancelled && ok && isMountedRef.current) {
        setToken(getAccessToken());
      }
    };
    void restoreSession();
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch current user profile when access token becomes available
  useEffect(() => {
    const fetchUser = async () => {
      if (accessToken && accessToken !== lastTokenRef.current) {
        logger.auth('Fetching user profile after token change');
        lastTokenRef.current = accessToken;
        const result = await usersApi.getMe();
        if (!isMountedRef.current) return;
        if (result.ok) {
          logger.auth('User profile loaded', { userId: result.data.id, displayName: result.data.displayName });
          setCurrentUser(result.data);
        } else {
          logger.warn('Auth', 'Failed to fetch user profile', result.error);
        }
      } else if (!accessToken) {
        logger.auth('Access token cleared, resetting user state');
        lastTokenRef.current = null;
        setCurrentUser(null);
      }
    };

    fetchUser();
  }, [accessToken]);

  const value = useMemo<AuthContextValue>(
    () => ({
      accessToken,
      isAuthenticated: accessToken !== null,
      currentUser,
      async loginWithAdmin(request) {
        logger.auth('Admin login attempt');
        const result = await authApi.loginWithAdmin(request);
        if (result.ok) {
          logger.auth('Admin login successful');
          setToken(result.data.access_token);
          // Fetch user profile after successful login
          const userResult = await usersApi.getMe();
          if (userResult.ok) {
            logger.auth('User profile loaded after login', { userId: userResult.data.id });
            setCurrentUser(userResult.data);
          }
        } else {
          logger.warn('Auth', 'Admin login failed', result.error);
        }
        return result;
      },
      async loginWithGoogle(request) {
        logger.auth('Google login attempt');
        const result = await authApi.loginWithGoogle(request);
        if (result.ok) {
          logger.auth('Google login successful');
          setToken(result.data.access_token);
          // Fetch user profile after successful login
          const userResult = await usersApi.getMe();
          if (userResult.ok) {
            logger.auth('User profile loaded after login', { userId: userResult.data.id });
            setCurrentUser(userResult.data);
          }
        } else {
          logger.warn('Auth', 'Google login failed', result.error);
        }
        return result;
      },
      logout() {
        logger.auth('User logout');
        // Best-effort server-side revoke; local state is cleared regardless.
        void authApi.logout();
        setAccessToken(null);
        setToken(null);
        setCurrentUser(null);
      },
      async refreshCurrentUser() {
        const result = await usersApi.getMe();
        if (!isMountedRef.current) return;
        if (result.ok) {
          logger.auth('User profile refreshed', { userId: result.data.id });
          setCurrentUser(result.data);
        } else {
          logger.warn('Auth', 'Failed to refresh user profile', result.error);
        }
      },
    }),
    [accessToken, currentUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

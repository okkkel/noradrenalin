// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';

const {
  getAccessTokenMock,
  setAccessTokenMock,
  refreshAccessTokenMock,
  setAuthFailureHandlerMock,
  authApiMock,
  usersApiMock,
} = vi.hoisted(() => ({
  getAccessTokenMock: vi.fn(() => null as string | null),
  setAccessTokenMock: vi.fn(),
  refreshAccessTokenMock: vi.fn().mockResolvedValue(false),
  setAuthFailureHandlerMock: vi.fn(),
  authApiMock: {
    loginWithAdmin: vi.fn(),
    loginWithGoogle: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
  },
  usersApiMock: {
    getMe: vi.fn().mockResolvedValue({ ok: false }),
  },
}));

vi.mock('../../api-client', () => ({
  getAccessToken: getAccessTokenMock,
  setAccessToken: setAccessTokenMock,
  refreshAccessToken: refreshAccessTokenMock,
  setAuthFailureHandler: setAuthFailureHandlerMock,
}));

vi.mock('../api/authApi', () => ({
  authApi: authApiMock,
}));

vi.mock('../../api/users', () => ({
  usersApi: usersApiMock,
}));

vi.mock('../../logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    auth: vi.fn(),
    api: vi.fn(),
  },
}));

afterEach(cleanup);

function Consumer() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="authed">{String(auth.isAuthenticated)}</span>
      <span data-testid="user">{auth.currentUser?.displayName ?? 'none'}</span>
      <button type="button" onClick={auth.logout}>
        logout
      </button>
    </div>
  );
}

describe('AuthContext', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAccessTokenMock.mockReturnValue(null);
    refreshAccessTokenMock.mockResolvedValue(false);
    usersApiMock.getMe.mockResolvedValue({ ok: false });
    authApiMock.logout.mockResolvedValue(undefined);
  });

  it('renders children', () => {
    render(
      <AuthProvider>
        <span data-testid="child">hello</span>
      </AuthProvider>,
    );
    expect(screen.getByTestId('child').textContent).toBe('hello');
  });

  it('starts unauthenticated when no token is available', () => {
    render(
      <AuthProvider>
        <Consumer />
      </AuthProvider>,
    );
    expect(screen.getByTestId('authed').textContent).toBe('false');
    expect(screen.getByTestId('user').textContent).toBe('none');
  });

  it('logout clears token and user state', async () => {
    getAccessTokenMock.mockReturnValue('tok-1');
    usersApiMock.getMe.mockResolvedValue({
      ok: true,
      data: {
        id: 'u1',
        username: 'alice',
        displayName: 'Alice',
        email: 'a@b.com',
        avatarUrl: null,
        createdAt: '2026-01-01',
        videosCount: 0,
        followersCount: 0,
        followingCount: 0,
        bio: null,
      },
    });

    render(
      <AuthProvider>
        <Consumer />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('authed').textContent).toBe('true');
    });
    await waitFor(() => {
      expect(screen.getByTestId('user').textContent).toBe('Alice');
    });

    fireEvent.click(screen.getByRole('button', { name: 'logout' }));

    await waitFor(() => {
      expect(screen.getByTestId('authed').textContent).toBe('false');
    });
    expect(screen.getByTestId('user').textContent).toBe('none');
    expect(setAccessTokenMock).toHaveBeenCalledWith(null);
    expect(authApiMock.logout).toHaveBeenCalled();
  });

  it('registers an auth failure handler on mount', () => {
    render(
      <AuthProvider>
        <Consumer />
      </AuthProvider>,
    );
    expect(setAuthFailureHandlerMock).toHaveBeenCalled();
  });
});

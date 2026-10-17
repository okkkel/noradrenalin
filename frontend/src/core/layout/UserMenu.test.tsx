// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { UserMenu } from './UserMenu';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

const { logoutMock, navigateMock, authState } = vi.hoisted(() => ({
  logoutMock: vi.fn(),
  navigateMock: vi.fn(),
  authState: {
    currentUser: {
      id: 'u1',
      displayName: 'Test User',
      username: 'testuser' as string | null,
      email: 'test.user@example.com' as string | null,
      avatarUrl: null,
    },
  },
}));

vi.mock('../auth/context/AuthContext', () => ({
  useAuth: () => ({ currentUser: authState.currentUser, logout: logoutMock }),
}));

vi.mock('../navigation/NavigationContext', () => ({
  useNavigation: () => ({ navigateToSidebar: navigateMock }),
}));

/** Renders the pathname so link navigation effects are observable. */
function LocationProbe() {
  const location = useLocation();
  return <span data-testid="probe-path">{location.pathname}</span>;
}

function renderMenu() {
  return render(
    <MemoryRouter initialEntries={['/for-you']}>
      <UserMenu />
      <LocationProbe />
    </MemoryRouter>,
  );
}

/** Profile area of the chip (avatar + name). */
function profileLink(): HTMLElement {
  return screen.getByRole('link', { name: /Test User/ });
}

/** Chevron toggle that opens the drop-up menu. */
function menuToggle(): HTMLElement {
  return screen.getByRole('button', { name: 'Toggle account menu' });
}

describe('UserMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.currentUser.username = 'testuser';
    authState.currentUser.email = 'test.user@example.com';
  });

  it('links the avatar/name area to the own profile and shows @username', () => {
    renderMenu();

    expect(profileLink().getAttribute('href')).toBe('/profile');
    expect(screen.getByText('@testuser')).toBeTruthy();
  });

  it('navigates to the own profile on a name-area click without opening the menu', () => {
    renderMenu();

    fireEvent.click(profileLink());

    expect(screen.getByTestId('probe-path').textContent).toBe('/profile');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('falls back to the (truncated) email when no username is set', () => {
    authState.currentUser.username = null;
    authState.currentUser.email = 'long.address@example.com';

    renderMenu();

    expect(screen.getByText('long.address@example.com')).toBeTruthy();
    expect(screen.queryByText(/^@/)).toBeNull();
  });

  it('opens the popover with Settings and Log out via the chevron toggle', () => {
    renderMenu();

    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(menuToggle());

    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Settings/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Log out/ })).toBeTruthy();
  });

  it('toggles the popover closed on a second chevron click', () => {
    renderMenu();

    fireEvent.click(menuToggle());
    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.click(menuToggle());
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('exposes the popover state via aria attributes on the toggle', () => {
    renderMenu();

    expect(menuToggle().getAttribute('aria-haspopup')).toBe('menu');
    expect(menuToggle().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(menuToggle());
    expect(menuToggle().getAttribute('aria-expanded')).toBe('true');
  });

  it('navigates to settings and closes the menu', () => {
    renderMenu();

    fireEvent.click(menuToggle());
    fireEvent.click(screen.getByRole('menuitem', { name: /Settings/ }));

    expect(navigateMock).toHaveBeenCalledWith('/settings');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('logs out via the menu item', () => {
    renderMenu();

    fireEvent.click(menuToggle());
    fireEvent.click(screen.getByRole('menuitem', { name: /Log out/ }));

    expect(logoutMock).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape', () => {
    renderMenu();

    fireEvent.click(menuToggle());
    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on an outside click', () => {
    renderMenu();

    fireEvent.click(menuToggle());
    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

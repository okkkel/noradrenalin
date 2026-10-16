// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { UserMenu } from './UserMenu';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

const { logoutMock, navigateMock } = vi.hoisted(() => ({
  logoutMock: vi.fn(),
  navigateMock: vi.fn(),
}));

vi.mock('../auth/context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: { id: 'u1', displayName: 'Test User', username: 'testuser', avatarUrl: null },
    logout: logoutMock,
  }),
}));

vi.mock('../navigation/NavigationContext', () => ({
  useNavigation: () => ({ navigateToSidebar: navigateMock }),
}));

function chip(): HTMLElement {
  return screen.getByRole('button', { name: /Test User/ });
}

describe('UserMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens a popover with Settings and Log out', () => {
    render(<UserMenu />);

    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(chip());

    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Settings/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Log out/ })).toBeTruthy();
  });

  it('exposes the popover state via aria attributes', () => {
    render(<UserMenu />);

    expect(chip().getAttribute('aria-haspopup')).toBe('menu');
    expect(chip().getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(chip());
    expect(chip().getAttribute('aria-expanded')).toBe('true');
  });

  it('navigates to settings and closes the menu', () => {
    render(<UserMenu />);

    fireEvent.click(chip());
    fireEvent.click(screen.getByRole('menuitem', { name: /Settings/ }));

    expect(navigateMock).toHaveBeenCalledWith('/settings');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('logs out via the menu item', () => {
    render(<UserMenu />);

    fireEvent.click(chip());
    fireEvent.click(screen.getByRole('menuitem', { name: /Log out/ }));

    expect(logoutMock).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape', () => {
    render(<UserMenu />);

    fireEvent.click(chip());
    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on an outside click', () => {
    render(<UserMenu />);

    fireEvent.click(chip());
    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

// @vitest-environment jsdom
/**
 * NotificationsBadge behaviour against the mocked unread endpoint: hidden at
 * zero, rendered/capped count, last value kept on failure and a refresh on
 * every route change.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';

import { fetchUnreadCount } from '../api';
import { NotificationsBadge } from './NotificationsBadge';

afterEach(cleanup);

vi.mock('../api', () => ({
  fetchUnreadCount: vi.fn(),
}));

const api = vi.mocked(fetchUnreadCount);

function NavButton() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate('/somewhere')}>
      go
    </button>
  );
}

function renderBadge(initialEntries: string[] = ['/notifications']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <NotificationsBadge />
      <NavButton />
    </MemoryRouter>,
  );
}

describe('NotificationsBadge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing while the unread count is zero', async () => {
    api.mockResolvedValue(0);

    const { container } = renderBadge();

    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(screen.queryByLabelText('unread notifications')).toBeNull();
    expect(container.textContent).toBe('go');
  });

  it('renders the unread count from the endpoint', async () => {
    api.mockResolvedValue(5);

    renderBadge();

    const badge = await screen.findByLabelText('unread notifications');
    expect(badge.textContent).toBe('5');
  });

  it('caps very large counts at 99+', async () => {
    api.mockResolvedValue(120);

    renderBadge();

    const badge = await screen.findByLabelText('unread notifications');
    expect(badge.textContent).toBe('99+');
  });

  it('keeps the last value when a refresh fails', async () => {
    api.mockResolvedValueOnce(2).mockRejectedValue(new Error('offline'));

    renderBadge();

    const badge = await screen.findByLabelText('unread notifications');
    expect(badge.textContent).toBe('2');

    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(api.mock.calls.length).toBeGreaterThan(1));
    expect(screen.getByLabelText('unread notifications').textContent).toBe('2');
  });

  it('refreshes on route changes', async () => {
    api.mockResolvedValue(1);

    renderBadge();
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'go' }));

    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  });
});

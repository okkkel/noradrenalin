// @vitest-environment jsdom
/**
 * NavBadge behaviour: driven by the real unread endpoint mock — hidden at 0,
 * counts rendered when > 0 (regression guard for the old hardcoded `'3'`).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { getUnreadCount } from '../api';
import { UnreadProvider } from '../UnreadProvider';
import { NavBadge } from './NavBadge';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

vi.mock('../api', () => ({
  getUnreadCount: vi.fn(),
}));

const api = vi.mocked(getUnreadCount);

function renderBadge() {
  return render(
    <MemoryRouter>
      <UnreadProvider>
        <NavBadge />
      </UnreadProvider>
    </MemoryRouter>,
  );
}

describe('NavBadge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing while the unread count is zero', async () => {
    api.mockResolvedValue({ total: 0 });

    const { container } = renderBadge();

    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(screen.queryByLabelText('unread messages')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('renders the real unread count from the endpoint', async () => {
    api.mockResolvedValue({ total: 3 });

    renderBadge();

    const badge = await screen.findByLabelText('unread messages');
    expect(badge.textContent).toBe('3');
  });

  it('caps very large counts at 99+', async () => {
    api.mockResolvedValue({ total: 120 });

    renderBadge();

    const badge = await screen.findByLabelText('unread messages');
    expect(badge.textContent).toBe('99+');
  });

  it('keeps the last value when a refresh fails', async () => {
    api.mockResolvedValueOnce({ total: 2 }).mockRejectedValue(new Error('offline'));

    renderBadge();

    const badge = await screen.findByLabelText('unread messages');
    expect(badge.textContent).toBe('2');

    // A focus-triggered refresh failure must not clear the badge.
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(api.mock.calls.length).toBeGreaterThan(1));
    expect(screen.getByLabelText('unread messages').textContent).toBe('2');
  });
});

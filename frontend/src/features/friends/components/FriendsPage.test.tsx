// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastHost, clearToasts } from '../../../core/ui';
import { FriendsPage } from './FriendsPage';
import { socialApi } from '../api/friends';

afterEach(cleanup);

vi.mock('../../../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'me' } }),
}));

vi.mock('../api/friends', () => ({
  socialApi: {
    follow: vi.fn(),
    unfollow: vi.fn(),
    fetchFriends: vi.fn(),
    fetchFriendRequests: vi.fn(),
    searchUsers: vi.fn(),
    fetchFollowRequests: vi.fn(),
    acceptFollowRequest: vi.fn(),
    declineFollowRequest: vi.fn(),
  },
}));

const api = vi.mocked(socialApi);

const requester = {
  user: { id: 'req-1', username: 'requester', displayName: 'Requester' },
  createdAt: '2026-10-16T10:00:00Z',
};

function renderPage() {
  return render(
    <MemoryRouter>
      <FriendsPage />
      <ToastHost />
    </MemoryRouter>
  );
}

describe('FriendsPage follow requests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearToasts();
    api.fetchFriends.mockResolvedValue({ users: [], nextCursor: null });
    api.fetchFriendRequests.mockResolvedValue({ requests: [] });
    api.fetchFollowRequests.mockResolvedValue({ requests: [requester] });
  });

  it('lists incoming follow requests with a count badge', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Follow requests' })).toBeTruthy();
    expect(await screen.findByText('Requester')).toBeTruthy();
    expect(screen.getByText('wants to follow you')).toBeTruthy();
    expect(screen.getByRole('status', { name: '1 new follow request' })).toBeTruthy();
  });

  it('accepts a request, removes the row and confirms with a toast', async () => {
    api.acceptFollowRequest.mockResolvedValue({ userId: 'req-1', status: 'accepted' });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));

    await waitFor(() => expect(api.acceptFollowRequest).toHaveBeenCalledWith('req-1'));
    await waitFor(() => expect(screen.queryByText('Requester')).toBeNull());
    expect((await screen.findByRole('status')).textContent).toContain('Requester now follows you.');
  });

  it('declines a request and removes the row', async () => {
    api.declineFollowRequest.mockResolvedValue({ userId: 'req-1', status: 'declined' });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Decline' }));

    await waitFor(() => expect(api.declineFollowRequest).toHaveBeenCalledWith('req-1'));
    await waitFor(() => expect(screen.queryByText('Requester')).toBeNull());
    expect((await screen.findByRole('status')).textContent).toContain(
      'Follow request from Requester declined.'
    );
  });

  it('rolls back a failed decision, reloads the inbox and shows a toast', async () => {
    api.acceptFollowRequest.mockRejectedValue(
      new Error('{"error":"Follow request is no longer pending"}')
    );

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not update the follow request.');
    expect(alert.textContent).toContain('Follow request is no longer pending');
    expect(alert.textContent).not.toContain('{"error"');
    // The inbox re-fetches after the failure so the row reappears.
    await waitFor(() => expect(api.fetchFollowRequests).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Requester')).toBeTruthy();
  });
});

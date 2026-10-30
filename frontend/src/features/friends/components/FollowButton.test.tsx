// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastHost, clearToasts } from '../../../core/ui';
import { FollowButton } from '../../../core/ui/FollowButton';
import { socialApi } from '../api/friends';

// Vitest globals are disabled: unmount between tests explicitly.
afterEach(cleanup);

vi.mock('../../../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'me' } }),
}));

vi.mock('../api/friends', () => ({
  socialApi: {
    follow: vi.fn(),
    unfollow: vi.fn(),
  },
}));

const mockFollow = vi.mocked(socialApi.follow);
const mockUnfollow = vi.mocked(socialApi.unfollow);

function renderButton(props: Parameters<typeof FollowButton>[0]) {
  return render(
    <>
      <FollowButton {...props} />
      <ToastHost />
    </>
  );
}

describe('FollowButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearToasts();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders nothing on the own user (own profile and own videos)', () => {
    const { container } = renderButton({ userId: 'me', initialStatus: 'none' });
    expect(container.querySelector('button')).toBeNull();
  });

  it('follows a public account with an optimistic flip', async () => {
    mockFollow.mockResolvedValue({ isFollowing: true, followersCount: 12, followStatus: 'following' });

    renderButton({ userId: 'other', initialStatus: 'none', displayName: 'Other User' });

    const button = screen.getByRole('button', { name: 'Follow Other User' });
    expect(button.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(button);

    await waitFor(() => expect(mockFollow).toHaveBeenCalledWith('other'));
    const settled = await screen.findByRole('button', { name: 'Following Other User. Click to unfollow.' });
    expect(settled.textContent).toBe('Following');
    expect(settled.getAttribute('aria-pressed')).toBe('true');
  });

  it('unfollows an approved follow through DELETE', async () => {
    mockUnfollow.mockResolvedValue({ isFollowing: false, followersCount: 11, followStatus: 'none' });

    renderButton({ userId: 'other', initialStatus: 'following', displayName: 'Other User' });
    fireEvent.click(screen.getByRole('button', { name: /Following Other User/ }));

    await waitFor(() => expect(mockUnfollow).toHaveBeenCalledWith('other'));
    expect((await screen.findByRole('button', { name: 'Follow Other User' })).textContent).toBe('Follow');
  });

  it('shows `Requested` for a pending private-account request and cancels it on click', async () => {
    mockUnfollow.mockResolvedValue({ isFollowing: false, followersCount: 3, followStatus: 'none' });

    renderButton({ userId: 'private', initialStatus: 'requested', displayName: 'Private Pat' });

    const button = screen.getByRole('button', { name: /Follow request to Private Pat is pending/ });
    expect(button.textContent).toBe('Requested');
    expect(button.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(button);

    await waitFor(() => expect(mockUnfollow).toHaveBeenCalledWith('private'));
    expect((await screen.findByRole('button', { name: 'Follow Private Pat' })).textContent).toBe('Follow');
  });

  it('offers `Follow back` when the other side has a pending request', async () => {
    mockFollow.mockResolvedValue({ isFollowing: true, followersCount: 4, followStatus: 'following' });

    renderButton({ userId: 'incoming', initialStatus: 'incoming', displayName: 'Incoming Ina' });

    const button = screen.getByRole('button', { name: /wants to follow you/ });
    expect(button.textContent).toBe('Follow back');

    fireEvent.click(button);
    await waitFor(() => expect(mockFollow).toHaveBeenCalledWith('incoming'));
  });

  it('rolls back and shows a themed toast when the request fails', async () => {
    mockFollow.mockRejectedValue(new Error('network down'));

    renderButton({ userId: 'other', initialStatus: 'none', displayName: 'Other User' });
    fireEvent.click(screen.getByRole('button', { name: 'Follow Other User' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not update the follow status');
    // Raw server detail as the second line instead of inline JSON.
    expect(alert.textContent).toContain('network down');
    expect((await screen.findByRole('button', { name: 'Follow Other User' })).textContent).toBe('Follow');
  });

  it('disables the button while the request is in flight', async () => {
    let resolveFollow!: (value: { isFollowing: boolean; followersCount: number; followStatus: 'following' }) => void;
    mockFollow.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFollow = resolve;
        })
    );

    renderButton({ userId: 'other', initialStatus: 'none', displayName: 'Other User' });
    const button = screen.getByRole('button', { name: 'Follow Other User' }) as HTMLButtonElement;
    fireEvent.click(button);

    await waitFor(() => expect(button.disabled).toBe(true));
    expect(button.getAttribute('aria-busy')).toBe('true');
    // Optimistic flip is visible while the request is pending.
    expect(button.textContent).toBe('Following');

    await act(async () => {
      resolveFollow({ isFollowing: true, followersCount: 1, followStatus: 'following' });
    });
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('renders the compact size variant used by the feed chip', () => {
    renderButton({ userId: 'other', initialStatus: 'none', size: 'sm' });
    const button = screen.getByRole('button', { name: 'Follow' });
    expect(button.className).toContain('rounded-full');
    expect(button.className).toContain('text-caption-md');
  });
});

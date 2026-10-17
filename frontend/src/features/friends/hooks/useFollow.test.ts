// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFollow } from './useFollow';
import { socialApi } from '../api/friends';

vi.mock('../api/friends', () => ({
  socialApi: {
    follow: vi.fn(),
    unfollow: vi.fn(),
  },
}));

const mockFollow = vi.mocked(socialApi.follow);
const mockUnfollow = vi.mocked(socialApi.unfollow);

describe('useFollow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('follows a public account and applies the server-confirmed status', async () => {
    mockFollow.mockResolvedValue({ isFollowing: true, followersCount: 5, followStatus: 'following' });

    const { result } = renderHook(() =>
      useFollow({ userId: 'user-1', initialStatus: 'none' })
    );

    await act(async () => {
      await result.current.toggle();
    });

    expect(mockFollow).toHaveBeenCalledWith('user-1');
    expect(result.current.status).toBe('following');
    expect(result.current.isFollowing).toBe(true);
    expect(result.current.isPending).toBe(false);
  });

  it('corrects the optimistic flip to `requested` for a private account', async () => {
    mockFollow.mockResolvedValue({ isFollowing: false, followersCount: 5, followStatus: 'requested' });

    const { result } = renderHook(() =>
      useFollow({ userId: 'private-1', initialStatus: 'none' })
    );

    let settled!: Promise<string>;
    act(() => {
      settled = result.current.toggle();
    });
    // Optimistic: public-case assumption until the server answers.
    expect(result.current.status).toBe('following');

    await act(async () => {
      await settled;
    });
    expect(result.current.status).toBe('requested');
  });

  it('cancels a pending request through DELETE', async () => {
    mockUnfollow.mockResolvedValue({ isFollowing: false, followersCount: 4, followStatus: 'none' });

    const { result } = renderHook(() =>
      useFollow({ userId: 'private-1', initialStatus: 'requested' })
    );

    await act(async () => {
      await result.current.toggle();
    });

    expect(mockUnfollow).toHaveBeenCalledWith('private-1');
    expect(result.current.status).toBe('none');
  });

  it('acts as follow when the other side has a pending request (`incoming`)', async () => {
    mockFollow.mockResolvedValue({ isFollowing: true, followersCount: 9, followStatus: 'following' });

    const { result } = renderHook(() =>
      useFollow({ userId: 'user-3', initialStatus: 'incoming' })
    );

    await act(async () => {
      await result.current.toggle();
    });

    expect(mockFollow).toHaveBeenCalledWith('user-3');
    expect(result.current.status).toBe('following');
  });

  it('rolls back the optimistic update and reports the failure', async () => {
    let rejectUnfollow!: (reason: Error) => void;
    mockUnfollow.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectUnfollow = reject;
        })
    );
    const onError = vi.fn();

    const { result } = renderHook(() =>
      useFollow({ userId: 'user-2', initialStatus: 'following', onError })
    );

    let settled!: Promise<string>;
    act(() => {
      settled = result.current.toggle();
    });

    // Optimistic flip happens immediately.
    expect(result.current.status).toBe('none');
    expect(result.current.isPending).toBe(true);

    await act(async () => {
      rejectUnfollow(new Error('network down'));
      await settled;
    });

    // Rollback restores the previous state and reports the raw error.
    expect(result.current.status).toBe('following');
    expect(result.current.isPending).toBe(false);
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
    expect(console.warn).toHaveBeenCalled();
  });

  it('keeps the legacy boolean input working', () => {
    const { result } = renderHook(() =>
      useFollow({ userId: 'user-4', initialIsFollowing: true })
    );

    expect(result.current.status).toBe('following');
    expect(result.current.isFollowing).toBe(true);
  });

  it('does nothing without a target user', async () => {
    const { result } = renderHook(() =>
      useFollow({ userId: null, initialStatus: 'none' })
    );

    let settled: string | undefined;
    await act(async () => {
      settled = await result.current.toggle();
    });

    expect(settled).toBe('none');
    expect(mockFollow).not.toHaveBeenCalled();
    expect(mockUnfollow).not.toHaveBeenCalled();
  });

  it('re-syncs when the target user changes (feed swiping)', async () => {
    type FollowProps = { userId: string; initialStatus: 'none' | 'following' };
    const { result, rerender } = renderHook(
      (props: FollowProps) => useFollow(props),
      { initialProps: { userId: 'a', initialStatus: 'none' } as FollowProps }
    );

    expect(result.current.status).toBe('none');

    rerender({ userId: 'b', initialStatus: 'following' });

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe('following');
  });
});

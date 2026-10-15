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

  it('applies the server-confirmed state after a successful follow', async () => {
    mockFollow.mockResolvedValue({ isFollowing: true, followersCount: 5 });

    const { result } = renderHook(() =>
      useFollow({ userId: 'user-1', initialIsFollowing: false })
    );

    await act(async () => {
      await result.current.toggle();
    });

    expect(mockFollow).toHaveBeenCalledWith('user-1');
    expect(result.current.isFollowing).toBe(true);
    expect(result.current.isPending).toBe(false);
  });

  it('rolls back the optimistic update when the request fails', async () => {
    let rejectUnfollow!: (reason: Error) => void;
    mockUnfollow.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectUnfollow = reject;
        })
    );

    const { result } = renderHook(() =>
      useFollow({ userId: 'user-2', initialIsFollowing: true })
    );

    let settled!: Promise<boolean>;
    act(() => {
      settled = result.current.toggle();
    });

    // Optimistic flip happens immediately.
    expect(result.current.isFollowing).toBe(false);
    expect(result.current.isPending).toBe(true);

    await act(async () => {
      rejectUnfollow(new Error('network down'));
      await settled;
    });

    // Rollback restores the previous state.
    expect(result.current.isFollowing).toBe(true);
    expect(result.current.isPending).toBe(false);
    expect(console.warn).toHaveBeenCalled();
  });

  it('does nothing without a target user', async () => {
    const { result } = renderHook(() => useFollow({ userId: null, initialIsFollowing: false }));

    let settled: boolean | undefined;
    await act(async () => {
      settled = await result.current.toggle();
    });

    expect(settled).toBe(false);
    expect(mockFollow).not.toHaveBeenCalled();
    expect(mockUnfollow).not.toHaveBeenCalled();
  });
});

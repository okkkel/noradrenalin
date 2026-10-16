import { useCallback, useEffect, useState } from 'react';
import type { Video, VideoAuthor } from '../../../core/types';
import { logger } from '../../../core/logger';
import { profileService, type ProfileData } from '../api/profileService';
import { socialApi } from '../../friends/api/friends';
import { useFollow } from '../../friends/hooks/useFollow';

export type { ProfileData } from '../api/profileService';

export interface UseProfileReturn {
  /** Profile data */
  profile: ProfileData | null;
  /** User's videos */
  videos: Video[];
  /** Loading state */
  loading: boolean;
  /** Error message */
  error: string | null;
  /** Whether it's the current user's profile */
  isOwnProfile: boolean;
  /** Refresh profile data */
  refresh: () => Promise<void>;
  /** Follow/unfollow user (optimistic with rollback) */
  toggleFollow: () => Promise<void>;
  /** Follow state */
  isFollowing: boolean;
  /** True while a follow request is in flight */
  isFollowPending: boolean;
  /** Users this profile follows (keyset paginated, loaded lazily) */
  following: VideoAuthor[];
  /** Whether another following page is available */
  hasMoreFollowing: boolean;
  /** True while a following page is loading */
  isLoadingFollowing: boolean;
  /** Loads the next page of the following list */
  loadFollowing: () => Promise<void>;
}

/**
 * Hook for fetching and managing profile data.
 *
 * Videos are normalized from the `{ videos, total }` payload of
 * `/api/users/{id}/videos`; follow mutations go through the shared social API
 * with optimistic updates and rollback.
 */
export function useProfile(userId?: string, currentUser?: { id: string } | null): UseProfileReturn {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState<VideoAuthor[]>([]);
  const [followingCursor, setFollowingCursor] = useState<string | null>(null);
  const [followingLoaded, setFollowingLoaded] = useState(false);
  const [isLoadingFollowing, setIsLoadingFollowing] = useState(false);

  const isOwnProfile = !userId;
  const targetUserId = userId ?? currentUser?.id;

  const fetchProfile = useCallback(async () => {
    if (!targetUserId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = isOwnProfile
        ? await profileService.fetchOwnProfile()
        : await profileService.fetchUserProfile(targetUserId);
      setProfile(result.profile);
      setVideos(result.videos);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not load profile';
      setError(message);
      logger.error('[Swipe] useProfile', 'Error fetching profile', err);
    } finally {
      setLoading(false);
    }
  }, [targetUserId, isOwnProfile]);

  const refresh = useCallback(async () => {
    await fetchProfile();
  }, [fetchProfile]);

  // Keep follow state and follower counter in sync with the confirmed server state.
  const handleFollowSettled = useCallback((confirmed: boolean) => {
    setProfile((prev) => {
      if (!prev || prev.isFollowing === confirmed) {
        return prev;
      }
      return {
        ...prev,
        isFollowing: confirmed,
        followersCount: Math.max(0, prev.followersCount + (confirmed ? 1 : -1)),
      };
    });
  }, []);

  const {
    isFollowing,
    isPending: isFollowPending,
    toggle,
  } = useFollow({
    userId: isOwnProfile ? null : targetUserId,
    initialIsFollowing: profile?.isFollowing ?? false,
    onSettled: handleFollowSettled,
  });

  const toggleFollow = useCallback(async () => {
    await toggle();
  }, [toggle]);

  const loadFollowing = useCallback(async () => {
    const loadMore = followingCursor !== null;
    if (!targetUserId || isLoadingFollowing || (followingLoaded && !loadMore)) {
      return;
    }

    setIsLoadingFollowing(true);
    try {
      const response = await socialApi.fetchFollowing(
        targetUserId,
        loadMore ? followingCursor : null
      );
      setFollowing((prev) => {
        const known = new Set(prev.map((user) => user.id));
        return loadMore
          ? [...prev, ...response.users.filter((user) => !known.has(user.id))]
          : response.users;
      });
      setFollowingCursor(response.nextCursor);
      setFollowingLoaded(true);
    } catch (err) {
      logger.warn('[Swipe] useProfile', 'Failed to load following list', err);
    } finally {
      setIsLoadingFollowing(false);
    }
  }, [targetUserId, followingCursor, followingLoaded, isLoadingFollowing]);

  // Fetch profile when the target user changes.
  // Deferred to a microtask so the initial synchronous setState does not
  // run directly inside the effect body (avoids cascading renders).
  useEffect(() => {
    if (targetUserId) {
      void Promise.resolve().then(fetchProfile);
    }
  }, [targetUserId, fetchProfile]);

  // Reset the following list when the target user changes.
  // Deferred to a microtask so the synchronous setState does not run directly
  // inside the effect body (avoids cascading renders).
  useEffect(() => {
    void Promise.resolve().then(() => {
      setFollowing([]);
      setFollowingCursor(null);
      setFollowingLoaded(false);
    });
  }, [targetUserId]);

  return {
    profile,
    videos,
    loading,
    error,
    isOwnProfile,
    refresh,
    toggleFollow,
    isFollowing,
    isFollowPending,
    following,
    hasMoreFollowing: followingCursor !== null,
    isLoadingFollowing,
    loadFollowing,
  };
}

import { useState, useCallback, useEffect } from 'react';
import { usersApi } from '../../../core/api/users';
import type { Video } from '../../../core/types';
import { logger } from '../../../core/logger';

export interface ProfileData {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  videosCount: number;
  followersCount: number;
  followingCount: number;
  bio?: string | null;
}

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
  /** Follow/unfollow user */
  toggleFollow: () => Promise<void>;
  /** Follow state */
  isFollowing: boolean;
}

/**
 * Hook for fetching and managing profile data
 */
export function useProfile(userId?: string, currentUser?: { id: string } | null): UseProfileReturn {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFollowing, setIsFollowing] = useState(false);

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
      if (isOwnProfile) {
        const [profileResult, videosResult] = await Promise.all([
          usersApi.getMe(),
          usersApi.getMyVideos(),
        ]);

        if (!profileResult.ok) {
          throw new Error(profileResult.error.message || 'Could not load profile');
        }

        setProfile({
          id: profileResult.data.id,
          username: profileResult.data.username,
          displayName: profileResult.data.displayName,
          avatarUrl: profileResult.data.avatarUrl,
          videosCount: profileResult.data.videosCount,
          followersCount: profileResult.data.followersCount ?? 0,
          followingCount: profileResult.data.followingCount ?? 0,
          bio: profileResult.data.bio,
        });

        if (videosResult.ok) {
          setVideos(videosResult.data);
        }
      } else {
        const [profileResult, videosResult] = await Promise.all([
          usersApi.getUser(targetUserId),
          usersApi.getUserVideos(targetUserId),
        ]);

        if (!profileResult.ok) {
          throw new Error(profileResult.error.message || 'Could not load profile');
        }

        setProfile({
          id: profileResult.data.id,
          username: profileResult.data.username,
          displayName: profileResult.data.displayName,
          avatarUrl: profileResult.data.avatarUrl,
          videosCount: profileResult.data.videosCount,
          followersCount: profileResult.data.followersCount ?? 0,
          followingCount: profileResult.data.followingCount ?? 0,
          bio: profileResult.data.bio,
        });

        if (videosResult.ok) {
          setVideos(videosResult.data);
        }
      }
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

  const toggleFollow = useCallback(async () => {
    // TODO: Implement follow API call
    setIsFollowing((prev) => !prev);
  }, []);

  // Fetch profile when the target user changes.
  // Deferred to a microtask so the initial synchronous setState does not
  // run directly inside the effect body (avoids cascading renders).
  useEffect(() => {
    if (targetUserId) {
      void Promise.resolve().then(fetchProfile);
    }
  }, [targetUserId, fetchProfile]);

  return {
    profile,
    videos,
    loading,
    error,
    isOwnProfile,
    refresh,
    toggleFollow,
    isFollowing,
  };
}
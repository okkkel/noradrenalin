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

export interface ProfileServiceCallbacks {
  onSuccess?: (profile: ProfileData, videos: Video[]) => void;
  onError?: (error: Error) => void;
}

/**
 * Service for handling profile data fetching
 */
export const profileService = {
  /**
   * Fetch current user's profile and videos
   */
  async fetchOwnProfile(
    accessToken: string | null,
    callbacks: ProfileServiceCallbacks = {}
  ): Promise<{ profile: ProfileData; videos: Video[] }> {
    if (!accessToken) {
      throw new Error('Not authenticated');
    }

    try {
      const [profileResult, videosResult] = await Promise.all([
        usersApi.getMe(),
        usersApi.getMyVideos(),
      ]);

      if (!profileResult.ok) {
        throw new Error(profileResult.error.message || 'Could not load profile');
      }

      const profile: ProfileData = {
        id: profileResult.data.id,
        username: profileResult.data.username,
        displayName: profileResult.data.displayName,
        avatarUrl: profileResult.data.avatarUrl,
        videosCount: profileResult.data.videosCount,
        followersCount: profileResult.data.followersCount ?? 0,
        followingCount: profileResult.data.followingCount ?? 0,
        bio: profileResult.data.bio,
      };

      const videos = videosResult.ok ? videosResult.data : [];

      callbacks.onSuccess?.(profile, videos);
      return { profile, videos };
    } catch (error) {
      const err = error instanceof Error ? error : new Error('Failed to fetch profile');
      callbacks.onError?.(err);
      logger.error('[Swipe] profileService', 'Error fetching own profile', error);
      throw err;
    }
  },

  /**
   * Fetch another user's profile and videos
   */
  async fetchUserProfile(
    userId: string,
    callbacks: ProfileServiceCallbacks = {}
  ): Promise<{ profile: ProfileData; videos: Video[] }> {
    try {
      const [profileResult, videosResult] = await Promise.all([
        usersApi.getUser(userId),
        usersApi.getUserVideos(userId),
      ]);

      if (!profileResult.ok) {
        throw new Error(profileResult.error.message || 'Could not load profile');
      }

      const profile: ProfileData = {
        id: profileResult.data.id,
        username: profileResult.data.username,
        displayName: profileResult.data.displayName,
        avatarUrl: profileResult.data.avatarUrl,
        videosCount: profileResult.data.videosCount,
        followersCount: profileResult.data.followersCount ?? 0,
        followingCount: profileResult.data.followingCount ?? 0,
        bio: profileResult.data.bio,
      };

      const videos = videosResult.ok ? videosResult.data : [];

      callbacks.onSuccess?.(profile, videos);
      return { profile, videos };
    } catch (error) {
      const err = error instanceof Error ? error : new Error('Failed to fetch profile');
      callbacks.onError?.(err);
      logger.error('[Swipe] profileService', 'Error fetching user profile', error);
      throw err;
    }
  },

  /**
   * Follow a user
   */
  async followUser(userId: string): Promise<void> {
    // TODO: Implement follow API call
    logger.info('[Swipe] profileService', 'Follow user', { userId });
  },

  /**
   * Unfollow a user
   */
  async unfollowUser(userId: string): Promise<void> {
    // TODO: Implement unfollow API call
    logger.info('[Swipe] profileService', 'Unfollow user', { userId });
  },

  /**
   * Update user profile
   */
  async updateProfile(data: Partial<ProfileData>): Promise<ProfileData> {
    // TODO: Implement update profile API call
    logger.info('[Swipe] profileService', 'Update profile', data);
    throw new Error('Not implemented');
  },
};
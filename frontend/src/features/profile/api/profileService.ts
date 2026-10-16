import { usersApi } from '../../../core/api/users';
import type { Video } from '../../../core/types';
import type { UserProfile } from '../../../core/auth/types/auth.types';
import { logger } from '../../../core/logger';
import { socialApi } from '../../friends/api/friends';

/** Profile view model used by {@link useProfile} and the profile page. */
export interface ProfileData {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  videosCount: number;
  followersCount: number;
  followingCount: number;
  /** Whether the current user follows this profile (`false` for own profile). */
  isFollowing: boolean;
  bio?: string | null;
}

/**
 * Normalizes the user-videos payload.
 *
 * `GET /api/users/me/videos` and `GET /api/users/{id}/videos` return
 * `{ videos, total }`, but `core/api/users.ts` still types them as `Video[]`
 * (frozen core file). This helper accepts both shapes.
 */
export function extractVideoList(data: unknown): Video[] {
  if (Array.isArray(data)) {
    return data as Video[];
  }
  if (data && typeof data === 'object') {
    const nested = (data as { videos?: unknown }).videos;
    if (Array.isArray(nested)) {
      return nested as Video[];
    }
  }
  return [];
}

/** Maps the backend `UserProfile` payload onto the view model. */
function toProfileData(source: UserProfile & { isFollowing?: boolean }): ProfileData {
  return {
    id: source.id,
    username: source.username,
    displayName: source.displayName,
    avatarUrl: source.avatarUrl,
    videosCount: source.videosCount,
    followersCount: source.followersCount ?? 0,
    followingCount: source.followingCount ?? 0,
    isFollowing: source.isFollowing ?? false,
    bio: source.bio,
  };
}

/** Service for handling profile data fetching and follow mutations. */
export const profileService = {
  /** Fetches the current user's profile and videos. */
  async fetchOwnProfile(): Promise<{ profile: ProfileData; videos: Video[] }> {
    const [profileResult, videosResult] = await Promise.all([
      usersApi.getMe(),
      usersApi.getMyVideos(),
    ]);

    if (!profileResult.ok) {
      throw new Error(profileResult.error.message || 'Could not load profile');
    }

    return {
      profile: toProfileData(profileResult.data),
      videos: videosResult.ok ? extractVideoList(videosResult.data) : [],
    };
  },

  /** Fetches another user's profile and public videos. */
  async fetchUserProfile(userId: string): Promise<{ profile: ProfileData; videos: Video[] }> {
    const [profileResult, videosResult] = await Promise.all([
      usersApi.getUser(userId),
      usersApi.getUserVideos(userId),
    ]);

    if (!profileResult.ok) {
      throw new Error(profileResult.error.message || 'Could not load profile');
    }

    return {
      profile: toProfileData(profileResult.data),
      videos: videosResult.ok ? extractVideoList(videosResult.data) : [],
    };
  },

  /** Follows a user (idempotent server-side). */
  async followUser(userId: string): Promise<void> {
    await socialApi.follow(userId);
  },

  /** Unfollows a user (idempotent server-side). */
  async unfollowUser(userId: string): Promise<void> {
    await socialApi.unfollow(userId);
  },

  /** Updates the user profile (no contract in this wave yet). */
  async updateProfile(data: Partial<ProfileData>): Promise<ProfileData> {
    void data;
    logger.warn('[Swipe] profileService', 'updateProfile is not implemented yet');
    throw new Error('Not implemented');
  },
};

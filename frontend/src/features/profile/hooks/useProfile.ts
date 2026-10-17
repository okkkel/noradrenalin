import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../../core/i18n';
import type { Video } from '../../../core/types';
import { logger } from '../../../core/logger';
import { profileService, type ProfileData } from '../api/profileService';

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
  /** Re-fetches profile and videos */
  refresh: () => Promise<void>;
  /** Merges a server-confirmed profile update into the local state */
  applyProfile: (update: (previous: ProfileData) => ProfileData) => void;
}

/**
 * Hook for fetching and managing profile data.
 *
 * The own profile is detected by **id**, not by the route: `/profile` (no
 * param) and `/profile/{ownId}` both resolve to the current user and load
 * through `/api/users/me`, so the page can offer "Edit profile" instead of
 * Message/Follow in either case.
 *
 * Videos are normalized from the `{ videos, total }` payload of
 * `/api/users/{id}/videos`. Follow state is rendered by the shared
 * `FollowButton` (friends feature); the hook itself no longer manages the
 * following list (wave-2 decision: the Following tab was removed).
 */
export function useProfile(
  userId?: string,
  currentUser?: { id: string } | null,
): UseProfileReturn {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Latest translator for fallback copy; the ref keeps the load callback
  // stable so a language switch does not refetch the profile.
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const isOwnProfile = !userId || (currentUser !== undefined && currentUser !== null && userId === currentUser.id);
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
      const message = err instanceof Error ? err.message : tRef.current('profile.error.load');
      setError(message);
      logger.error('[Swipe] useProfile', 'Error fetching profile', err);
    } finally {
      setLoading(false);
    }
  }, [targetUserId, isOwnProfile]);

  const refresh = useCallback(async () => {
    await fetchProfile();
  }, [fetchProfile]);

  const applyProfile = useCallback((update: (previous: ProfileData) => ProfileData) => {
    setProfile((previous) => (previous ? update(previous) : previous));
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
    applyProfile,
  };
}

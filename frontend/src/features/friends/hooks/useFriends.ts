import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../../core/i18n';
import type { VideoAuthor } from '../../../core/types';
import { logger } from '../../../core/logger';
import { socialApi, type FriendRequestItem } from '../api/friends';

/** Return value of {@link useFriends}. */
export interface UseFriendsResult {
  /** Accepted friends. */
  friends: VideoAuthor[];
  /** Incoming pending friend requests. */
  requests: FriendRequestItem[];
  /** True during the initial or manual refresh load. */
  loading: boolean;
  /** Error message of the last full load, if any. */
  error: string | null;
  /** Reloads friends and requests. */
  refresh: () => Promise<void>;
  /** Sends a friend request; returns true on success. */
  sendRequest: (userId: string) => Promise<boolean>;
  /** Accepts an incoming request (optimistic); returns true on success. */
  acceptRequest: (userId: string) => Promise<boolean>;
  /** Declines an incoming request (optimistic); returns true on success. */
  declineRequest: (userId: string) => Promise<boolean>;
}

/**
 * Loads the current user's friends and incoming friend requests and exposes
 * optimistic accept/decline actions. The accepted/declined request disappears
 * immediately; on failure the server state is re-fetched.
 */
export function useFriends(): UseFriendsResult {
  const [friends, setFriends] = useState<VideoAuthor[]>([]);
  const [requests, setRequests] = useState<FriendRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Latest translator for fallback copy; the ref keeps the load callback
  // stable so a language switch does not refetch the lists.
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const [friendsResponse, requestsResponse] = await Promise.all([
        socialApi.fetchFriends(),
        socialApi.fetchFriendRequests(),
      ]);
      setFriends(friendsResponse.users);
      setRequests(requestsResponse.requests);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : tRef.current('friends.error.load');
      setError(message);
      logger.warn('[Swipe] useFriends', 'Failed to load friends', reason);
    } finally {
      setLoading(false);
    }
  }, []);

  // Deferred to a microtask so synchronous setState in `refresh` does not run
  // directly inside the effect body.
  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  const loadFriendsQuiet = useCallback(async (): Promise<void> => {
    try {
      const response = await socialApi.fetchFriends();
      setFriends(response.users);
    } catch (reason) {
      logger.warn('[Swipe] useFriends', 'Failed to refresh friends list', reason);
    }
  }, []);

  const loadRequestsQuiet = useCallback(async (): Promise<void> => {
    try {
      const response = await socialApi.fetchFriendRequests();
      setRequests(response.requests);
    } catch (reason) {
      logger.warn('[Swipe] useFriends', 'Failed to refresh friend requests', reason);
    }
  }, []);

  const sendRequest = useCallback(async (userId: string): Promise<boolean> => {
    try {
      await socialApi.sendFriendRequest(userId);
      return true;
    } catch (reason) {
      logger.warn('[Swipe] useFriends', 'Sending friend request failed', reason);
      return false;
    }
  }, []);

  const respond = useCallback(
    async (userId: string, action: 'accept' | 'decline'): Promise<boolean> => {
      // Optimistic: the request leaves the inbox immediately.
      setRequests((prev) => prev.filter((request) => request.user.id !== userId));
      try {
        if (action === 'accept') {
          await socialApi.acceptFriendRequest(userId);
          await loadFriendsQuiet();
        } else {
          await socialApi.declineFriendRequest(userId);
        }
        return true;
      } catch (reason) {
        logger.warn('[Swipe] useFriends', `Friend request ${action} failed`, reason);
        await loadRequestsQuiet();
        return false;
      }
    },
    [loadFriendsQuiet, loadRequestsQuiet]
  );

  const acceptRequest = useCallback(
    (userId: string) => respond(userId, 'accept'),
    [respond]
  );
  const declineRequest = useCallback(
    (userId: string) => respond(userId, 'decline'),
    [respond]
  );

  return { friends, requests, loading, error, refresh, sendRequest, acceptRequest, declineRequest };
}

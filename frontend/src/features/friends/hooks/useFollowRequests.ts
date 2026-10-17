import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { socialApi, type FollowRequestItem } from '../api/friends';

/** One incoming follow request (private accounts). */
export type { FollowRequestItem } from '../api/friends';

/** Outcome of an accept/decline attempt; carries the raw failure for the toast. */
export interface FollowRequestOutcome {
  ok: boolean;
  /** Raw error of a failed attempt (`undefined` on success). */
  error?: unknown;
}

/** Return value of {@link useFollowRequests}. */
export interface UseFollowRequestsResult {
  /** Incoming pending follow requests of the current user. */
  requests: FollowRequestItem[];
  /** True during the initial or manual load. */
  loading: boolean;
  /** Error message of the last full load, if any. */
  error: string | null;
  /** Reloads the inbox. */
  refresh: () => Promise<void>;
  /** Accepts a request (optimistic); the requester then follows the viewer. */
  accept: (userId: string) => Promise<FollowRequestOutcome>;
  /** Declines a request (optimistic). */
  decline: (userId: string) => Promise<FollowRequestOutcome>;
}

/**
 * Loads the current user's incoming follow requests (private accounts) and
 * exposes optimistic accept/decline actions.
 *
 * The row disappears immediately; a failed mutation re-fetches the inbox so
 * the UI never drifts from the server. Requester profiles keep their shape
 * (`VideoAuthor`), so rows can reuse the friends list markup.
 */
export function useFollowRequests(): UseFollowRequestsResult {
  const [requests, setRequests] = useState<FollowRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Latest translator for fallback copy; the ref keeps `refresh` stable so a
  // language switch does not re-fetch the inbox.
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const response = await socialApi.fetchFollowRequests();
      setRequests(response.requests);
    } catch (reason) {
      const message =
        reason instanceof Error && reason.message
          ? reason.message
          : tRef.current('friends.follow_requests.error.load');
      setError(message);
      logger.warn('[Swipe] useFollowRequests', 'Failed to load follow requests', reason);
    } finally {
      setLoading(false);
    }
  }, []);

  // Deferred to a microtask so the synchronous setState in `refresh` does not
  // run directly inside the effect body.
  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  const reloadQuiet = useCallback(async (): Promise<void> => {
    try {
      const response = await socialApi.fetchFollowRequests();
      setRequests(response.requests);
    } catch (reason) {
      logger.warn('[Swipe] useFollowRequests', 'Failed to refresh follow requests', reason);
    }
  }, []);

  const respond = useCallback(
    async (userId: string, action: 'accept' | 'decline'): Promise<FollowRequestOutcome> => {
      // Optimistic: the request leaves the inbox immediately.
      setRequests((prev) => prev.filter((request) => request.user.id !== userId));
      try {
        if (action === 'accept') {
          await socialApi.acceptFollowRequest(userId);
        } else {
          await socialApi.declineFollowRequest(userId);
        }
        return { ok: true };
      } catch (reason) {
        logger.warn('[Swipe] useFollowRequests', `Follow request ${action} failed`, reason);
        await reloadQuiet();
        return { ok: false, error: reason };
      }
    },
    [reloadQuiet]
  );

  const accept = useCallback(
    (userId: string) => respond(userId, 'accept'),
    [respond]
  );
  const decline = useCallback(
    (userId: string) => respond(userId, 'decline'),
    [respond]
  );

  return { requests, loading, error, refresh, accept, decline };
}

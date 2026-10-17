import { useCallback, useEffect, useRef, useState } from 'react';
import { socialApi, type FollowResponse, type FollowStatus } from '../api/friends';
import { logger } from '../../../core/logger';

/** Options for {@link useFollow}. */
export interface UseFollowOptions {
  /** Target user; `null`/`undefined` disables the hook (e.g. own profile). */
  userId?: string | null;
  /** Server-side follow state (`GET /api/users/{id}` → `followStatus`). */
  initialStatus?: FollowStatus;
  /**
   * Legacy boolean input (`VideoAuthor.isFollowing`); maps to
   * `following`/`none` and is ignored when `initialStatus` is set.
   */
  initialIsFollowing?: boolean;
  /** Called with the server-confirmed state after a successful toggle. */
  onSettled?: (status: FollowStatus, response: FollowResponse) => void;
  /** Called with the raw failure after a rolled-back toggle (e.g. for a toast). */
  onError?: (error: unknown) => void;
}

/** Return value of {@link useFollow}. */
export interface UseFollowResult {
  /** Current (optimistic) viewer-relative follow state. */
  status: FollowStatus;
  /** Convenience flag: `status === 'following'`. */
  isFollowing: boolean;
  /** True while a follow/unfollow request is in flight. */
  isPending: boolean;
  /**
   * Toggles optimistically and resolves with the server-confirmed status
   * (the previous status when the request failed or no target is set).
   */
  toggle: () => Promise<FollowStatus>;
}

/** Resolves the incoming state props into one status value. */
function resolveInitialStatus(
  initialStatus: FollowStatus | undefined,
  initialIsFollowing: boolean | undefined,
): FollowStatus {
  if (initialStatus) return initialStatus;
  return initialIsFollowing ? 'following' : 'none';
}

/** Status derived from a follow response (defensive for older servers). */
function confirmedStatus(response: FollowResponse): FollowStatus {
  if (response.followStatus) return response.followStatus;
  return response.isFollowing ? 'following' : 'none';
}

/**
 * Shared Follow state with optimistic updates and rollback.
 *
 * The UI flips immediately (`follow` → `following` as the common public case,
 * `unfollow`/cancel → `none`; a private-account request corrects to
 * `requested` once the server responds) and rolls back on failure. State
 * re-syncs whenever the target user or its server-side state changes (e.g.
 * while swiping through the feed).
 */
export function useFollow({
  userId,
  initialStatus,
  initialIsFollowing = false,
  onSettled,
  onError,
}: UseFollowOptions): UseFollowResult {
  const [status, setStatus] = useState<FollowStatus>(() =>
    resolveInitialStatus(initialStatus, initialIsFollowing)
  );
  const [isPending, setIsPending] = useState(false);
  const isPendingRef = useRef(false);
  const statusRef = useRef(status);
  const userIdRef = useRef(userId);
  const onSettledRef = useRef(onSettled);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  // Re-sync with the server state when the target user or its state changes.
  // Deferred to a microtask so the reset does not run synchronously inside the
  // effect body (avoids cascading renders); an explicit toggle started in the
  // meantime always wins, never the stale prop state.
  useEffect(() => {
    const next = resolveInitialStatus(initialStatus, initialIsFollowing);
    void Promise.resolve().then(() => {
      if (isPendingRef.current) return;
      statusRef.current = next;
      setStatus(next);
      setIsPending(false);
    });
  }, [userId, initialStatus, initialIsFollowing]);

  const apply = useCallback((next: FollowStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const toggle = useCallback(async (): Promise<FollowStatus> => {
    const target = userId;
    const previous = statusRef.current;
    if (!target || isPendingRef.current) {
      return previous;
    }

    // `none`/`incoming` → follow (or follow back); `following`/`requested` → unfollow/cancel.
    const actingAsFollow = previous === 'none' || previous === 'incoming';
    isPendingRef.current = true;
    setIsPending(true);
    apply(actingAsFollow ? 'following' : 'none');

    try {
      const response = actingAsFollow
        ? await socialApi.follow(target)
        : await socialApi.unfollow(target);
      const confirmed = confirmedStatus(response);
      if (userIdRef.current === target) {
        apply(confirmed);
        onSettledRef.current?.(confirmed, response);
      }
      return confirmed;
    } catch (error) {
      if (userIdRef.current === target) {
        apply(previous);
        onErrorRef.current?.(error);
      }
      logger.warn('[Swipe] useFollow', 'Follow toggle failed, rolled back', { userId: target, error });
      return previous;
    } finally {
      isPendingRef.current = false;
      if (userIdRef.current === target) {
        setIsPending(false);
      }
    }
  }, [userId, apply]);

  return { status, isFollowing: status === 'following', isPending, toggle };
}

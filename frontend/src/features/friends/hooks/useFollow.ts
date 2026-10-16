import { useCallback, useEffect, useRef, useState } from 'react';
import { socialApi } from '../api/friends';
import { logger } from '../../../core/logger';

/** Options for {@link useFollow}. */
export interface UseFollowOptions {
  /** Target user; `null`/`undefined` disables the hook (e.g. own profile). */
  userId?: string | null;
  /** Server-side follow state of the target user. */
  initialIsFollowing?: boolean;
  /** Called with the server-confirmed state after a successful toggle. */
  onSettled?: (isFollowing: boolean) => void;
}

/** Return value of {@link useFollow}. */
export interface UseFollowResult {
  /** Current (optimistic) follow state. */
  isFollowing: boolean;
  /** True while a follow/unfollow request is in flight. */
  isPending: boolean;
  /** Toggles optimistically; resolves with the server-confirmed state. */
  toggle: () => Promise<boolean>;
}

/**
 * Shared Follow state with optimistic updates and rollback.
 *
 * The UI flips immediately; if the request fails the previous state is
 * restored and a warning is logged. State re-syncs whenever the target user or
 * its server-side state changes (e.g. while swiping through the feed).
 */
export function useFollow({
  userId,
  initialIsFollowing = false,
  onSettled,
}: UseFollowOptions): UseFollowResult {
  const [isFollowing, setIsFollowing] = useState(initialIsFollowing);
  const [isPending, setIsPending] = useState(false);
  const isPendingRef = useRef(false);
  const userIdRef = useRef(userId);
  const onSettledRef = useRef(onSettled);

  useEffect(() => {
    userIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);

  // Re-sync with the server state when the target user changes.
  // Deferred to a microtask so the reset does not run synchronously inside
  // the effect body (avoids cascading renders).
  useEffect(() => {
    void Promise.resolve().then(() => {
      setIsFollowing(initialIsFollowing);
      setIsPending(false);
      isPendingRef.current = false;
    });
  }, [userId, initialIsFollowing]);

  const toggle = useCallback(async (): Promise<boolean> => {
    const target = userId;
    if (!target || isPendingRef.current) {
      return isFollowing;
    }

    const previous = isFollowing;
    isPendingRef.current = true;
    setIsPending(true);
    setIsFollowing(!previous);

    try {
      const response = previous ? await socialApi.unfollow(target) : await socialApi.follow(target);
      const confirmed = response.isFollowing;
      if (userIdRef.current === target) {
        setIsFollowing(confirmed);
        onSettledRef.current?.(confirmed);
      }
      return confirmed;
    } catch (error) {
      if (userIdRef.current === target) {
        setIsFollowing(previous);
      }
      logger.warn('[Swipe] useFollow', 'Follow toggle failed, rolled back', { userId: target, error });
      return previous;
    } finally {
      isPendingRef.current = false;
      if (userIdRef.current === target) {
        setIsPending(false);
      }
    }
  }, [userId, isFollowing]);

  return { isFollowing, isPending, toggle };
}

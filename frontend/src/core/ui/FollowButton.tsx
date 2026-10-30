import { useCallback } from 'react';
import { useAuth } from '../auth/context/AuthContext';
import { useTranslation } from '../i18n';
import { useToast } from './Toast';
import type { FollowResponse, FollowStatus } from '../../features/friends/api/friends';
import { useFollow } from '../../features/friends/hooks/useFollow';
import { apiErrorMessage } from '../../features/friends/utils/errorMessages';

/** Props for {@link FollowButton}. */
export interface FollowButtonProps {
  /** Target user; the button renders nothing without one. */
  userId?: string | null;
  /** Server-side follow state of the target user (`followStatus`). */
  initialStatus?: FollowStatus;
  /**
   * Legacy boolean state (`VideoAuthor.isFollowing`); maps to
   * `following`/`none` and is ignored when `initialStatus` is set.
   */
  initialIsFollowing?: boolean;
  /** Visual size: `sm` for feed overlays, `md` for profile headers. */
  size?: 'sm' | 'md';
  /** Display name of the target, used in the accessible label only. */
  displayName?: string;
  /** Extra classes merged onto the button. */
  className?: string;
  /** Called with the server-confirmed state after a successful toggle. */
  onSettled?: (status: FollowStatus, response: FollowResponse) => void;
}

/** Visual + accessible copy per follow state (`.btn`-independent skin). */
const STATE_STYLES: Record<
  FollowStatus,
  { labelKey: string; ariaKey: string; pressed: boolean; skin: string }
> = {
  none: {
    labelKey: 'friends.action.follow',
    ariaKey: 'friends.follow.a11y.follow',
    pressed: false,
    skin: 'bg-primary text-text-inverse hover:bg-primary-hover',
  },
  following: {
    labelKey: 'friends.action.following',
    ariaKey: 'friends.follow.a11y.following',
    pressed: true,
    skin: 'bg-surface-high text-text-primary border border-border-default hover:bg-surface-active',
  },
  requested: {
    labelKey: 'friends.action.requested',
    ariaKey: 'friends.follow.a11y.requested',
    pressed: true,
    skin: 'bg-surface-high text-text-secondary border border-border-default hover:bg-surface-active',
  },
  incoming: {
    labelKey: 'friends.follow.back',
    ariaKey: 'friends.follow.a11y.incoming',
    pressed: false,
    skin: 'bg-primary text-text-inverse hover:bg-primary-hover',
  },
};

/**
 * Follow/Following toggle with optimistic updates and rollback.
 *
 * Covers all four states of the backend contract: public accounts
 * (follow/unfollow), private accounts (request/cancel) and `incoming` (the
 * other side asked to follow you → "Follow back"). Failures roll the state
 * back and surface as a themed toast.
 *
 * Renders nothing for the own user, so the own profile and one's own videos
 * never show a Follow chip.
 */
export function FollowButton({
  userId,
  initialStatus,
  initialIsFollowing = false,
  size = 'md',
  displayName,
  className = '',
  onSettled,
}: FollowButtonProps) {
  const { currentUser } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();

  const handleError = useCallback(
    (error: unknown) => {
      const { message, details } = apiErrorMessage(t, error, 'friends.follow.error');
      toast.error(message, { details });
    },
    [t, toast]
  );

  const { status, isPending, toggle } = useFollow({
    userId,
    initialStatus,
    initialIsFollowing,
    onSettled,
    onError: handleError,
  });

  const handleClick = useCallback(() => {
    void toggle();
  }, [toggle]);

  // Never offer to follow yourself (own profile, own feed/detail videos).
  if (!userId || userId === currentUser?.id) {
    return null;
  }

  const state = STATE_STYLES[status];
  const sizeClass =
    size === 'sm'
      ? 'px-3 py-1 text-caption-md rounded-full'
      : 'px-6 py-2.5 text-body-sm rounded-xl';

  const ariaLabel = displayName ? t(state.ariaKey, { name: displayName }) : undefined;

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      aria-pressed={state.pressed}
      aria-busy={isPending}
      aria-label={ariaLabel}
      data-follow-status={status}
      className={`font-semibold transition-colors disabled:opacity-60 disabled:cursor-progress ${state.skin} ${sizeClass} ${className}`}
    >
      {t(state.labelKey)}
    </button>
  );
}
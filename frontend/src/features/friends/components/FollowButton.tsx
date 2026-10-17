import { useCallback } from 'react';
import { useTranslation } from '../../../core/i18n';
import { useFollow } from '../hooks/useFollow';

/** Props for {@link FollowButton}. */
export interface FollowButtonProps {
  /** Target user; the button renders nothing without one. */
  userId?: string | null;
  /** Server-side follow state of the target user. */
  initialIsFollowing?: boolean;
  /** Visual size: `sm` for feed overlays, `md` for profile headers. */
  size?: 'sm' | 'md';
  /** Extra classes merged onto the button. */
  className?: string;
  /** Called with the server-confirmed state after a successful toggle. */
  onSettled?: (isFollowing: boolean) => void;
}

/**
 * Follow/Following toggle with optimistic updates and rollback.
 * Shared by feed, video detail, profile lists and friends.
 */
export function FollowButton({
  userId,
  initialIsFollowing = false,
  size = 'md',
  className = '',
  onSettled,
}: FollowButtonProps) {
  const { t } = useTranslation();
  const { isFollowing, isPending, toggle } = useFollow({ userId, initialIsFollowing, onSettled });

  const handleClick = useCallback(() => {
    void toggle();
  }, [toggle]);

  if (!userId) {
    return null;
  }

  const sizeClass =
    size === 'sm'
      ? 'px-3 py-1 text-caption-md rounded-full'
      : 'px-6 py-2.5 text-body-sm rounded-xl';

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      aria-pressed={isFollowing}
      className={`font-semibold transition-colors disabled:opacity-60 ${
        isFollowing
          ? 'bg-surface-high text-text-primary border border-border-default hover:bg-surface-active'
          : 'bg-primary text-text-inverse hover:bg-primary-hover'
      } ${sizeClass} ${className}`}
    >
      {isFollowing ? t('friends.action.following') : t('friends.action.follow')}
    </button>
  );
}

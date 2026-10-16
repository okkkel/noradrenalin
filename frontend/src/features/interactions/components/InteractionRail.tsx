import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Avatar, Icon } from '../../../core/ui';
import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { formatCount } from '../../../core/utils/format';
import { interactionsApi } from '../api';
import { applyOptimisticReaction } from '../optimistic';
import type { ReactionSlot } from '../types';
import { saveApi } from './saveApi';

/**
 * Wave-1 implementation extended in wave 2 (icons via `core/ui/Icon`, broken
 * heart for dislike, save/bookmark button, creator avatar). Exported types and
 * existing prop names stay frozen (see CONTRACTS.md); `author` and `shareUrl`
 * are additive optional props.
 */
export interface InteractionStats {
  likeCount: number;
  dislikeCount: number;
  shareCount: number;
  commentCount: number;
  myReaction: 'like' | 'dislike' | null;
  /** Wave-2 addendum: viewer's bookmark state (`GET /stats`). */
  saved?: boolean;
}

/** Minimal creator info shown pinned at the top of the rail. */
export interface RailAuthor {
  id: string;
  username?: string | null;
  avatarUrl?: string | null;
}

export interface InteractionRailProps {
  videoId: string;
  stats: InteractionStats;
  onOpenComments(): void;
  /**
   * Invoked with the (possibly relative) share URL when the user asks to
   * share. The parent runs the share flow and persists the counter **after a
   * completed action** — this rail never posts a share itself.
   */
  onShareResolved?(shareUrl: string): void;
  /** Creator shown at the top of the rail; click opens the profile. */
  author?: RailAuthor;
  /** Deep link of the video, passed back to `onShareResolved`. */
  shareUrl?: string;
}

/** Derives the viewer reaction from the authoritative server flags. */
function reactionFromFlags(liked: boolean, disliked: boolean): InteractionStats['myReaction'] {
  if (liked) return 'like';
  if (disliked) return 'dislike';
  return null;
}

/** Checks whether two stats snapshots differ in any displayed field. */
function statsChanged(a: InteractionStats, b: InteractionStats): boolean {
  return (
    a.likeCount !== b.likeCount ||
    a.dislikeCount !== b.dislikeCount ||
    a.shareCount !== b.shareCount ||
    a.commentCount !== b.commentCount ||
    a.myReaction !== b.myReaction ||
    (a.saved ?? false) !== (b.saved ?? false)
  );
}

/** Shared classes for the 36px icon actions (design: hairline, no shadow). */
const actionButtonClass =
  'flex h-9 w-9 items-center justify-center rounded-lg border border-hairline bg-surface-elevated/80 transition-all duration-fast active:scale-95 disabled:opacity-60';
const activeColor = 'text-primary';
const inactiveColor = 'text-text-secondary hover:text-text-primary hover:bg-surface-elevated';

/** One labelled icon action of the rail. */
function RailAction({
  label,
  active = false,
  pressed,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={pressed}
      className={`${actionButtonClass} ${active ? activeColor : inactiveColor}`}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

/** Counter under an action button. */
function RailCount({ children }: { children: ReactNode }) {
  return (
    <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums">
      {children}
    </span>
  );
}

/**
 * Right interaction rail: creator avatar, like, dislike (broken heart),
 * comments, save/bookmark and share.
 *
 * Reactions and the save toggle update optimistically and roll back to the
 * previous snapshot when the server rejects. The parent's `stats` prop stays
 * authoritative: whenever its values change, the local overlay is reset.
 */
export function InteractionRail({
  videoId,
  stats,
  onOpenComments,
  onShareResolved,
  author,
  shareUrl,
}: InteractionRailProps) {
  const [current, setCurrent] = useState<InteractionStats>(stats);
  const [pending, setPending] = useState(false);
  const [pendingSave, setPendingSave] = useState(false);
  const lastPropsRef = useRef(stats);
  const { t } = useTranslation();

  // Parent props are authoritative: only sync when the values actually
  // changed (a parent re-render with an equal snapshot must not clobber an
  // in-flight optimistic update).
  useEffect(() => {
    const previous = lastPropsRef.current;
    lastPropsRef.current = stats;
    if (statsChanged(previous, stats)) {
      setCurrent(stats);
    }
  }, [stats]);

  const toggleReaction = useCallback(
    async (slot: ReactionSlot) => {
      if (pending) return;

      const previous = current;
      const active =
        slot === 'like' ? current.myReaction === 'like' : current.myReaction === 'dislike';
      setCurrent(applyOptimisticReaction(current, slot, !active));
      setPending(true);

      const result = active
        ? slot === 'like'
          ? await interactionsApi.unlike(videoId)
          : await interactionsApi.undislike(videoId)
        : slot === 'like'
          ? await interactionsApi.like(videoId)
          : await interactionsApi.dislike(videoId);

      setPending(false);

      if (result.ok) {
        setCurrent((prev) => ({
          ...prev,
          likeCount: result.data.likeCount,
          dislikeCount: result.data.dislikeCount,
          myReaction: reactionFromFlags(result.data.liked, result.data.disliked),
        }));
      } else {
        logger.warn('InteractionRail', 'Reaction failed, rolling back', {
          videoId,
          slot,
          statusCode: result.error.statusCode,
        });
        setCurrent(previous);
      }
    },
    [current, pending, videoId],
  );

  const toggleSave = useCallback(async () => {
    if (pendingSave) return;

    const previous = current;
    const nextSaved = !(current.saved ?? false);
    setCurrent((prev) => ({ ...prev, saved: nextSaved }));
    setPendingSave(true);

    const result = nextSaved ? await saveApi.save(videoId) : await saveApi.unsave(videoId);
    setPendingSave(false);

    if (result.ok) {
      setCurrent((prev) => ({ ...prev, saved: result.data.saved }));
    } else {
      logger.warn('InteractionRail', 'Save toggle failed, rolling back', {
        videoId,
        statusCode: result.error.statusCode,
      });
      setCurrent(previous);
    }
  }, [current, pendingSave, videoId]);

  const handleShareClick = useCallback(() => {
    onShareResolved?.(shareUrl ?? '');
  }, [onShareResolved, shareUrl]);

  const liked = current.myReaction === 'like';
  const disliked = current.myReaction === 'dislike';
  const saved = current.saved ?? false;

  return (
    <aside
      className="flex flex-col items-center gap-3 p-2"
      data-video-id={videoId}
      data-purpose="interaction-rail"
    >
      {author && (
        <Link
          aria-label={t('rail.a11y.open_profile', {
            name: author.username ?? t('rail.creator_fallback'),
          })}
          className="block overflow-hidden rounded-full border border-hairline transition-opacity hover:opacity-80"
          to={`/profile/${author.id}`}
        >
          <Avatar
            name={author.username ?? t('rail.creator_fallback')}
            size="sm"
            src={author.avatarUrl}
          />
        </Link>
      )}

      <div className="flex flex-col items-center gap-1">
        <RailAction
          active={liked}
          disabled={pending}
          label={liked ? t('rail.a11y.unlike') : t('rail.a11y.like')}
          onClick={() => void toggleReaction('like')}
          pressed={liked}
        >
          <Icon className={liked ? 'animate-like-pop' : ''} filled={liked} name="favorite" />
        </RailAction>
        <RailCount>{formatCount(current.likeCount)}</RailCount>
      </div>

      <div className="flex flex-col items-center gap-1">
        <RailAction
          active={disliked}
          disabled={pending}
          label={disliked ? t('rail.a11y.undislike') : t('rail.a11y.dislike')}
          onClick={() => void toggleReaction('dislike')}
          pressed={disliked}
        >
          <Icon filled={disliked} name="heart_broken" />
        </RailAction>
        <RailCount>{formatCount(current.dislikeCount)}</RailCount>
      </div>

      <div className="flex flex-col items-center gap-1">
        <RailAction label={t('rail.a11y.comments')} onClick={onOpenComments}>
          <Icon name="chat_bubble" />
        </RailAction>
        <RailCount>{formatCount(current.commentCount)}</RailCount>
      </div>

      <div className="flex flex-col items-center gap-1">
        <RailAction
          active={saved}
          disabled={pendingSave}
          label={saved ? t('rail.a11y.unsave') : t('rail.a11y.save')}
          onClick={() => void toggleSave()}
          pressed={saved}
        >
          <Icon className={saved ? 'animate-like-pop' : ''} filled={saved} name="bookmark" />
        </RailAction>
      </div>

      <div className="flex flex-col items-center gap-1">
        <RailAction label={t('rail.a11y.share')} onClick={handleShareClick}>
          <Icon name="share" />
        </RailAction>
        <RailCount>{formatCount(current.shareCount)}</RailCount>
      </div>
    </aside>
  );
}

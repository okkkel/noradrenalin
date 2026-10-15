import { useCallback, useEffect, useRef, useState } from 'react';
import { logger } from '../../../core/logger';
import { formatCount } from '../../../core/utils/format';
import { interactionsApi } from '../api';
import { applyOptimisticReaction } from '../optimistic';
import type { ReactionSlot } from '../types';

/**
 * Wave-1 implementation — the exported types and prop names are frozen
 * (see CONTRACTS.md), agent A binds this component.
 */
export interface InteractionStats {
  likeCount: number;
  dislikeCount: number;
  shareCount: number;
  commentCount: number;
  myReaction: 'like' | 'dislike' | null;
}

export interface InteractionRailProps {
  videoId: string;
  stats: InteractionStats;
  onOpenComments(): void;
  onShareResolved?(shareUrl: string): void;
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
    a.myReaction !== b.myReaction
  );
}

const actionButtonClass =
  'w-10 h-10 rounded-full bg-surface-elevated/90 border border-border-subtle flex items-center justify-center transition-all duration-fast active:scale-95 disabled:opacity-60';
const activeColor = 'text-primary';
const inactiveColor = 'text-text-primary hover:text-primary/70';

/**
 * Right interaction rail: like, dislike, comments and share.
 *
 * Reactions update optimistically and roll back to the previous snapshot when
 * the server rejects (or the request fails). The parent's `stats` prop stays
 * authoritative: whenever its values change, the local overlay is reset.
 */
export function InteractionRail({
  videoId,
  stats,
  onOpenComments,
  onShareResolved,
}: InteractionRailProps) {
  const [current, setCurrent] = useState<InteractionStats>(stats);
  const [pending, setPending] = useState(false);
  const [sharing, setSharing] = useState(false);
  const lastPropsRef = useRef(stats);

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

  const share = useCallback(async () => {
    if (sharing) return;
    setSharing(true);
    const result = await interactionsApi.share(videoId);
    setSharing(false);

    if (result.ok) {
      setCurrent((prev) => ({ ...prev, shareCount: result.data.shareCount }));
      onShareResolved?.(result.data.shareUrl);
    } else {
      logger.warn('InteractionRail', 'Share failed', {
        videoId,
        statusCode: result.error.statusCode,
      });
    }
  }, [onShareResolved, sharing, videoId]);

  const liked = current.myReaction === 'like';
  const disliked = current.myReaction === 'dislike';

  return (
    <aside
      className="flex flex-col items-center gap-3 p-2"
      data-video-id={videoId}
      data-purpose="interaction-rail"
    >
      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => void toggleReaction('like')}
          disabled={pending}
          aria-label={liked ? 'Unlike' : 'Like'}
          aria-pressed={liked}
          className={`${actionButtonClass} ${liked ? activeColor : inactiveColor}`}
        >
          <span
            className="material-symbols-outlined text-icon-lg"
            style={{
              fontVariationSettings: `'FILL' ${liked ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' 24`,
            }}
          >
            favorite
          </span>
        </button>
        <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums">
          {formatCount(current.likeCount)}
        </span>
      </div>

      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => void toggleReaction('dislike')}
          disabled={pending}
          aria-label={disliked ? 'Remove dislike' : 'Dislike'}
          aria-pressed={disliked}
          className={`${actionButtonClass} ${disliked ? activeColor : inactiveColor}`}
        >
          <span
            className="material-symbols-outlined text-icon-lg"
            style={{
              fontVariationSettings: `'FILL' ${disliked ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' 24`,
            }}
          >
            thumb_down
          </span>
        </button>
        <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums">
          {formatCount(current.dislikeCount)}
        </span>
      </div>

      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={onOpenComments}
          aria-label="Show comments"
          className={`${actionButtonClass} ${inactiveColor}`}
        >
          <span className="material-symbols-outlined text-icon-lg">chat_bubble</span>
        </button>
        <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums">
          {formatCount(current.commentCount)}
        </span>
      </div>

      <div className="flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => void share()}
          disabled={sharing}
          aria-label="Share video"
          className={`${actionButtonClass} ${inactiveColor}`}
        >
          <span className="material-symbols-outlined text-icon-lg">share</span>
        </button>
        <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums">
          {formatCount(current.shareCount)}
        </span>
      </div>
    </aside>
  );
}

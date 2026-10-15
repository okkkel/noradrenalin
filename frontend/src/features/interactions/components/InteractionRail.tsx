import { formatCount } from '../../../core/utils/format';

/**
 * Wave-0 STUB — Agent B replaces the body in Wave 1.
 * The exported types and prop names are frozen (see CONTRACTS.md).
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

export function InteractionRail({ videoId, stats, onOpenComments }: InteractionRailProps) {
  return (
    <div className="flex flex-col items-center gap-2" data-video-id={videoId}>
      <span className="text-caption-sm text-text-secondary">♥ {formatCount(stats.likeCount)}</span>
      <button
        type="button"
        onClick={onOpenComments}
        className="text-caption-sm text-text-secondary hover:text-text-primary transition-colors"
      >
        Comments {formatCount(stats.commentCount)}
      </button>
      <span className="text-caption-sm text-text-secondary">↗ {formatCount(stats.shareCount)}</span>
    </div>
  );
}

import { useCallback, useState } from 'react';
import type { Video } from '../../../core/types';
import { formatCount } from '../../../core/utils/format';
import { Avatar } from '../../../core/ui';

/** Props for the ActionsSidebar component. */
interface ActionsSidebarProps {
  /** Current video (for avatar and like count). */
  video: Video | null;
  /** Whether the current user has liked this video. */
  isLiked: boolean;
  /** Callback when like button is pressed. */
  onLike: () => void;
  /** Whether the current user has saved this video. */
  isSaved: boolean;
  /** Callback when save button is pressed. */
  onSave: () => void;
  /** Callback when comments button is pressed. */
  onComment: () => void;
  /** Callback when share button is pressed. */
  onShare: () => void;
  /** Current comments count. */
  commentsCount: number;
  /** Whether comments panel is open. */
  commentsOpen: boolean;
}

/**
 * Right action rail: creator avatar with follow button, like, comment, save, share.
 *
 * Purely presentational – every displayed value is derived from props; the
 * parent owns like/save state so there are no local mirrors to keep in sync.
 */
export function ActionsSidebar({
  video,
  isLiked,
  onLike,
  isSaved,
  onSave,
  onComment,
  onShare,
  commentsCount,
  commentsOpen,
}: ActionsSidebarProps) {
  const [copied, setCopied] = useState(false);

  // Derived display values (video.likesCount excludes the viewer's like).
  const likesCount = (video?.likesCount ?? 0) + (isLiked ? 1 : 0);

  const handleShare = useCallback(async () => {
    const url = video?.shareUrl || window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const textArea = document.createElement('textarea');
      textArea.value = url;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
    onShare();
  }, [video?.shareUrl, onShare]);

  const actionButtonClass =
    'w-10 h-10 rounded-full bg-surface-elevated/90 border border-border-subtle flex items-center justify-center transition-all duration-fast active:scale-95';
  const activeColor = 'text-primary';
  const inactiveColor = 'text-text-primary hover:text-primary/70';

  return (
    <aside className="flex flex-col items-center gap-3 p-2" data-purpose="actions-sidebar">
      {/* Creator Avatar with Follow Button */}
      <div className="relative w-10 h-10">
        <Avatar
          src={video?.author.avatarUrl}
          name={video?.author.displayName ?? 'Creator'}
          size="md"
        />
        <button
          onClick={() => {}}
          aria-label="Follow creator"
          className="absolute -bottom-1 -right-1 w-5 h-5 bg-primary rounded-full flex items-center justify-center text-text-inverse border-2 border-surface shadow-lg active:scale-95 transition-transform"
          type="button"
        >
          <span className="material-symbols-outlined text-icon-sm">add</span>
        </button>
      </div>

      {/* Like Button */}
      <div className="flex flex-col items-center gap-1">
        <button
          onClick={onLike}
          aria-label={isLiked ? 'Unlike' : 'Like'}
          className={`${actionButtonClass} ${isLiked ? activeColor : inactiveColor}`}
          type="button"
        >
          <span
            className="material-symbols-outlined text-icon-lg"
            style={{
              fontVariationSettings: `'FILL' ${isLiked ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' 24`,
            }}
          >
            favorite
          </span>
        </button>
        <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums transition-all duration-fast">
          {formatCount(likesCount)}
        </span>
      </div>

      {/* Comment Button */}
      <div className="flex flex-col items-center gap-1">
        <button
          onClick={onComment}
          aria-label={commentsOpen ? 'Close comments' : 'Show comments'}
          className={`${actionButtonClass} ${commentsOpen ? activeColor : inactiveColor}`}
          type="button"
        >
          <span
            className="material-symbols-outlined text-icon-lg"
            style={{
              fontVariationSettings: `'FILL' ${commentsOpen ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' 24`,
            }}
          >
            chat_bubble
          </span>
        </button>
        <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums transition-all duration-fast">
          {formatCount(commentsCount)}
        </span>
      </div>

      {/* Save/Bookmark Button */}
      <div className="flex flex-col items-center gap-1">
        <button
          onClick={onSave}
          aria-label={isSaved ? 'Unsave' : 'Save'}
          className={`${actionButtonClass} ${isSaved ? activeColor : inactiveColor}`}
          type="button"
        >
          <span
            className="material-symbols-outlined text-icon-lg"
            style={{
              fontVariationSettings: `'FILL' ${isSaved ? 1 : 0}, 'wght' 400, 'GRAD' 0, 'opsz' 24`,
            }}
          >
            bookmark
          </span>
        </button>
        <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums">0</span>
      </div>

      {/* Share Button */}
      <div className="flex flex-col items-center gap-1">
        <button
          onClick={handleShare}
          aria-label="Share video"
          className={`${actionButtonClass} ${inactiveColor}`}
          type="button"
        >
          <span className="material-symbols-outlined text-icon-lg">share</span>
        </button>
        <span className="text-caption-xs font-semibold text-text-primary/90 tabular-nums">
          {copied ? 'Copied' : '0'}
        </span>
      </div>
    </aside>
  );
}

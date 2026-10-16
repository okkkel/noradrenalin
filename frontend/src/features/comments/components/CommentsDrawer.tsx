import { formatCount } from '../../../core/utils/format';

/**
 * Wave-0 STUB — Agent B replaces the body in Wave 1.
 * The exported types and prop names are frozen (see CONTRACTS.md).
 */
export interface CommentsDrawerProps {
  videoId: string;
  open: boolean;
  onClose(): void;
  commentCount: number;
}

export function CommentsDrawer({ videoId, open, onClose, commentCount }: CommentsDrawerProps) {
  if (!open) return null;

  return (
    <aside
      aria-label="Comments"
      data-video-id={videoId}
      className="fixed right-0 top-0 bottom-14 z-50 flex w-comments-drawer max-w-screen-90 flex-col border-l border-border-subtle bg-surface-low"
    >
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border-subtle px-4">
        <strong className="text-body-md">Comments · {formatCount(commentCount)}</strong>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
          aria-label="Close comments"
        >
          <span className="material-symbols-outlined">close</span>
        </button>
      </header>
      <p className="p-4 text-body-sm text-text-secondary">Comment thread — coming soon.</p>
    </aside>
  );
}

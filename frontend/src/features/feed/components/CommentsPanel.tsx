import type { CommentData } from '../../../core/types';
import { formatTimeAgo, formatCount } from '../../../core/utils/format';

interface CommentProps {
  comment: CommentData;
  onLike: (commentId: string) => void;
  onReply: (commentId: string) => void;
}

/**
 * Individual comment component with author info, text, and actions.
 */
export function Comment({ comment, onLike, onReply }: CommentProps) {
  const isPinned = comment.isAuthor && !comment.id.startsWith('comment-');
  const isUser = comment.id.startsWith('comment-');

  return (
    <article className={`flex gap-3 ${isPinned ? 'mb-4' : 'mb-4'} relative`} data-comment-id={comment.id}>
      <div className="w-7 h-7 flex-shrink-0 rounded-full bg-surface-high flex items-center justify-center overflow-hidden">
        {comment.author.avatarUrl ? (
          <img src={comment.author.avatarUrl} alt="" className="w-full h-full object-cover" />
        ) : (
          <span className="material-symbols-outlined text-caption-md text-text-secondary">person</span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <strong className="text-body-sm text-text-primary">@{comment.author.username}</strong>
          {isPinned && (
            <span className="px-1.5 py-0.5 text-caption-xs font-medium text-text-inverse bg-primary rounded-full">Author</span>
          )}
          {isUser && (
            <span className="px-1.5 py-0.5 text-caption-xs font-medium text-text-inverse bg-primary rounded-full">You</span>
          )}
          <time className="text-caption-xs text-text-secondary">{formatTimeAgo(comment.timestamp)}</time>
        </div>
        <p className="text-body-sm text-text-primary/95">{comment.text}</p>
        <div className="flex items-center gap-3 mt-2">
          <button type="button" className="text-caption-sm text-text-secondary hover:text-text-primary" onClick={() => onReply(comment.id)}>Reply</button>
          <button
            type="button"
            className={`flex items-center gap-1 text-caption-sm transition-colors ${comment.isLiked ? 'text-primary' : 'text-text-secondary hover:text-primary'}`}
            onClick={() => onLike(comment.id)}
          >
            <span className="material-symbols-outlined" style={{ fontVariationSettings: `'FILL' ${comment.isLiked ? 1 : 0}` }}>favorite</span>
            <span className="tabular-nums">{formatCount(comment.likesCount)}</span>
          </button>
          {comment.repliesCount && (
            <button type="button" className="text-caption-sm text-text-secondary hover:text-text-primary">
              View {comment.repliesCount} replies
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

interface CommentInputProps {
  onSubmit: (text: string) => void;
  placeholder?: string;
}

/**
 * Comment input form with emoji button and submit.
 */
export function CommentInput({ onSubmit, placeholder = 'Add a comment…' }: CommentInputProps) {
  return (
    <form onSubmit={(e) => { e.preventDefault(); }} className="p-4 border-t border-border-subtle">
      <div className="flex items-center gap-2">
        <button type="button" className="p-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors" aria-label="Add emoji">
          <span className="material-symbols-outlined">emoji_emotions</span>
        </button>
        <input
          type="text"
          placeholder={placeholder}
          className="flex-1 px-4 py-2.5 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-xl focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent placeholder:text-text-secondary"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              const target = e.target as HTMLInputElement;
              if (target.value.trim()) {
                onSubmit(target.value);
                target.value = '';
              }
            }
          }}
        />
        <button type="submit" className="p-2 rounded-lg text-text-inverse bg-primary hover:bg-primary-hover transition-colors" aria-label="Post comment">
          <span className="material-symbols-outlined">arrow_upward</span>
        </button>
      </div>
    </form>
  );
}
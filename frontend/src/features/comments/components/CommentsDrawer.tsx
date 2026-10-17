import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { Avatar, Icon } from '../../../core/ui';
import { useTranslation } from '../../../core/i18n';
import type { VideoAuthor } from '../../../core/types';
import { formatCount, formatTimeAgo } from '../../../core/utils/format';
import { useDebounce } from '../../../core/utils/hooks/useDebounce';
import { commentsApi } from '../api';
import { useCommentThread } from '../hooks/useCommentThread';
import { findMentionQuery } from '../mention';
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  MENTION_MIN_QUERY_LENGTH,
  type Comment,
  type UserSearchResult,
} from '../types';

/**
 * Wave-1 implementation — the exported types and prop names are frozen
 * (see CONTRACTS.md), agent A binds this component.
 */
export interface CommentsDrawerProps {
  videoId: string;
  open: boolean;
  onClose(): void;
  commentCount: number;
}

function SortButton({
  active,
  label,
  ariaLabel,
  onClick,
}: {
  active: boolean;
  label: string;
  ariaLabel: string;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={active}
      className={`flex h-8 items-center gap-1.5 rounded-lg border px-3 text-caption-md transition-colors ${
        active
          ? 'border-hairline-strong bg-surface-elevated text-text-primary'
          : 'border-hairline text-text-secondary hover:border-hairline-strong hover:text-text-primary'
      }`}
    >
      {active && <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />}
      {label}
    </button>
  );
}

function CommentRow({
  comment,
  canDelete,
  onLike,
  onDelete,
}: {
  comment: Comment;
  canDelete: boolean;
  onLike(): void;
  onDelete(): void;
}) {
  const { t, tp } = useTranslation();
  return (
    <li className="flex gap-3" data-comment-id={comment.id}>
      <Avatar src={comment.author.avatarUrl} name={comment.author.displayName} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-caption-sm">
          <span className="font-semibold text-text-primary">{comment.author.displayName}</span>
          <span className="text-text-secondary">{formatTimeAgo(comment.createdAt)}</span>
        </div>
        <p className="whitespace-pre-wrap break-words text-body-sm text-text-primary">
          {comment.body}
        </p>
        {comment.imageUrl && (
          <img
            src={comment.imageUrl}
            alt={t('comments.image_alt')}
            className="mt-2 max-h-60 rounded-lg object-cover"
          />
        )}
        <div className="mt-1 flex items-center gap-3 text-caption-sm text-text-secondary">
          <button
            type="button"
            onClick={onLike}
            aria-label={comment.liked ? t('comments.a11y.unlike') : t('comments.a11y.like')}
            aria-pressed={comment.liked}
            className={`flex items-center gap-1 transition-colors ${
              comment.liked ? 'text-primary' : 'hover:text-text-primary'
            }`}
          >
            <Icon
              className={comment.liked ? 'animate-like-pop' : ''}
              filled={comment.liked}
              name="favorite"
              size={16}
            />
            {formatCount(comment.likeCount)}
          </button>
          {comment.repliesCount > 0 && (
            <span>{tp('comments.replies', comment.repliesCount)}</span>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={onDelete}
              aria-label={t('comments.a11y.delete')}
              className="hover:text-error"
            >
              {t('comments.delete')}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * Right-hand comment drawer for one video.
 *
 * Loads the thread with cursor pagination and `new`/`top` sorting, posts with
 * an optimistic placeholder (rollback + error banner on failure), supports
 * author-only deletion, debounced `@`-autocomplete via agent A's user search,
 * and an image picker (presign → PUT with progress → post).
 */
export function CommentsDrawer({ videoId, open, onClose, commentCount }: CommentsDrawerProps) {
  const { currentUser } = useAuth();
  const { t } = useTranslation();

  const currentAuthor = useMemo<VideoAuthor>(
    () => ({
      id: currentUser?.id ?? 'current-user',
      username: currentUser?.username ?? null,
      displayName: currentUser?.displayName ?? t('comments.you'),
      avatarUrl: currentUser?.avatarUrl ?? null,
    }),
    [currentUser, t],
  );

  const {
    comments,
    totalCount,
    sort,
    loading,
    loadingMore,
    posting,
    error,
    hasMore,
    setSort,
    loadMore,
    postComment,
    deleteComment,
    toggleLike,
    clearError,
  } = useCommentThread({ videoId, open, initialCount: commentCount, currentAuthor });

  const [text, setText] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [mentionResults, setMentionResults] = useState<{
    query: string;
    users: UserSearchResult[];
  }>({ query: '', users: [] });
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const debouncedMention = useDebounce(mention?.query ?? '', 300);

  // Debounced mention lookup against agent A's user search. Results are
  // tagged with the query they belong to, so stale entries are never shown
  // and no state has to be cleared synchronously in the effect body.
  useEffect(() => {
    if (!open || debouncedMention.length < MENTION_MIN_QUERY_LENGTH) return;

    let cancelled = false;
    void (async () => {
      const result = await commentsApi.searchUsers(debouncedMention);
      if (!cancelled) {
        setMentionResults({
          query: debouncedMention,
          users: result.ok ? result.data.slice(0, 6) : [],
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [debouncedMention, open]);

  const suggestions =
    open &&
    debouncedMention === mentionResults.query &&
    debouncedMention.length >= MENTION_MIN_QUERY_LENGTH
      ? mentionResults.users
      : [];

  const handleTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    setText(value);
    const caret = event.target.selectionStart ?? value.length;
    setMention(findMentionQuery(value, caret));
  };

  const handlePost = async () => {
    // Image-only comments are allowed: text is optional when an image is
    // attached (backend validation of empty bodies is tracked separately).
    if ((!text.trim() && !imageFile) || posting) return;
    clearError();
    setLocalError(null);

    const posted = await postComment({
      body: text,
      imageFile,
      onUploadProgress: setUploadPercent,
    });
    setUploadPercent(null);

    if (posted) {
      setText('');
      setImageFile(null);
      setMention(null);
      setMentionResults({ query: '', users: [] });
    }
  };

  const handleTextKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && suggestions.length > 0) {
      setMentionResults({ query: '', users: [] });
      setMention(null);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void handlePost();
    }
  };

  const applySuggestion = (user: UserSearchResult) => {
    if (!mention || !user.username) return;
    const caret = mention.start + 1 + mention.query.length;
    setText(`${text.slice(0, mention.start)}@${user.username} ${text.slice(caret)}`);
    setMention(null);
    setMentionResults({ query: '', users: [] });
    textareaRef.current?.focus();
  };

  const handlePickFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!file) return;

    if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setLocalError(t('comments.error.image_type'));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setLocalError(t('comments.error.image_size'));
      return;
    }

    setLocalError(null);
    setImageFile(file);
  };

  if (!open) return null;

  const visibleError = localError ?? error;

  return (
    <aside
      aria-label={t('comments.a11y.drawer')}
      data-video-id={videoId}
      className="fixed right-0 top-0 bottom-14 z-50 flex w-comments-drawer max-w-screen-90 animate-fade-in flex-col border-l border-hairline bg-surface-low"
    >
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-hairline px-4">
        <strong className="text-body-md">
          {t('comments.title', { count: formatCount(totalCount) })}
        </strong>
        <button
          type="button"
          onClick={onClose}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
          aria-label={t('comments.a11y.close')}
        >
          <Icon name="close" />
        </button>
      </header>

      <div className="flex items-center gap-2 border-b border-hairline px-3 py-2">
        <SortButton
          active={sort === 'new'}
          label={t('comments.sort.newest')}
          ariaLabel={t('comments.a11y.sort_newest')}
          onClick={() => setSort('new')}
        />
        <SortButton
          active={sort === 'top'}
          label={t('comments.sort.top')}
          ariaLabel={t('comments.a11y.sort_top')}
          onClick={() => setSort('top')}
        />
      </div>

      {visibleError && (
        <p
          role="alert"
          className="border-b border-hairline px-4 py-2 text-caption-sm text-error"
        >
          {visibleError}
        </p>
      )}

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {loading ? (
          <p className="text-body-sm text-text-secondary">{t('comments.loading')}</p>
        ) : comments.length === 0 ? (
          <p className="text-body-sm text-text-secondary">{t('comments.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {comments.map((comment) => (
              <CommentRow
                key={comment.id}
                comment={comment}
                canDelete={comment.author.id === currentAuthor.id}
                onLike={() => void toggleLike(comment.id)}
                onDelete={() => void deleteComment(comment.id)}
              />
            ))}
          </ul>
        )}

        {hasMore && (
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore}
            className="mt-4 w-full rounded-lg border border-hairline py-2 text-caption-sm text-text-secondary transition-colors hover:text-text-primary disabled:opacity-60"
          >
            {loadingMore ? t('comments.loading_more') : t('comments.load_more')}
          </button>
        )}
      </div>

      <footer className="shrink-0 border-t border-hairline p-3">
        {suggestions.length > 0 && (
          <ul
            aria-label={t('comments.a11y.mentions')}
            className="mb-2 max-h-40 overflow-y-auto rounded-lg border border-hairline bg-surface-elevated"
          >
            {suggestions.map((user) => (
              <li key={user.id}>
                <button
                  type="button"
                  onClick={() => applySuggestion(user)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-caption-sm hover:bg-surface-hover"
                >
                  <Avatar src={user.avatarUrl} name={user.displayName} size="xs" />
                  <span className="font-medium text-text-primary">{user.displayName}</span>
                  {user.username && <span className="text-text-secondary">@{user.username}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}

        {imageFile && (
          <div className="mb-2 flex items-center justify-between rounded-lg bg-surface-elevated px-3 py-1.5 text-caption-sm">
            <span className="truncate text-text-primary">{imageFile.name}</span>
            <span className="flex items-center gap-2">
              {uploadPercent !== null && (
                <span className="text-text-secondary">{uploadPercent}%</span>
              )}
              <button
                type="button"
                aria-label={t('comments.a11y.remove_image')}
                onClick={() => setImageFile(null)}
                className="text-text-secondary hover:text-text-primary"
              >
                <Icon name="close" className="text-icon-sm" />
              </button>
            </span>
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={handleTextChange}
            onKeyDown={handleTextKeyDown}
            placeholder={t('comments.placeholder')}
            aria-label={t('comments.a11y.text')}
            rows={2}
            maxLength={2000}
            className="min-h-10 flex-1 resize-none rounded-lg border border-hairline bg-surface-elevated px-3 py-2 text-body-sm text-text-primary placeholder:text-text-secondary focus:border-primary focus:outline-none"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept={ALLOWED_IMAGE_TYPES.join(',')}
            aria-label={t('comments.a11y.attach_image')}
            className="hidden"
            onChange={handlePickFile}
          />
          <button
            type="button"
            aria-label={t('comments.a11y.attach_image')}
            onClick={() => fileInputRef.current?.click()}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-text-secondary transition-colors hover:text-text-primary"
          >
            <Icon name="image" />
          </button>
          <button
            type="button"
            aria-label={t('comments.a11y.post')}
            onClick={() => void handlePost()}
            disabled={posting || (!text.trim() && !imageFile)}
            className="h-10 rounded-lg bg-primary px-4 text-caption-md font-semibold text-text-inverse transition-opacity disabled:opacity-60"
          >
            {posting ? t('comments.posting') : t('comments.post')}
          </button>
        </div>
      </footer>
    </aside>
  );
}

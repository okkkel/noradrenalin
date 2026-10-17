import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { Avatar, Button, Icon, Modal } from '../../../core/ui';
import { useTranslation } from '../../../core/i18n';
import { validateSourceImage } from '../../../core/media/imageProcessing';
import type { VideoAuthor } from '../../../core/types';
import { formatCount, formatTimeAgo } from '../../../core/utils/format';
import { useDebounce } from '../../../core/utils/hooks/useDebounce';
import { commentsApi } from '../api';
import { useCommentThread } from '../hooks/useCommentThread';
import { findMentionQuery } from '../mention';
import { commentImageErrorMessage } from '../utils/commentImage';
import {
  MENTION_MIN_QUERY_LENGTH,
  type Comment,
  type UserSearchResult,
} from '../types';

/**
 * Wave-1 implementation — the exported types and prop names are frozen
 * (see CONTRACTS.md), agent A binds this component.
 *
 * Presentation note (drawer wave): the panel is a fixed overlay anchored to
 * the app content area (below the top bar, right edge) and animates in/out in
 * place — it never participates in the feed's flex layout, so opening/closing
 * cannot shift the video. A click-away backdrop is rendered without dimming on
 * desktop (the feed stays visible) and with the quiet scrim on small screens
 * (where the panel covers most of the viewport); all styling lives in the
 * `.comments-*` classes of `src/index.css`.
 */
export interface CommentsDrawerProps {
  videoId: string;
  open: boolean;
  onClose(): void;
  commentCount: number;
}

/** Close animation budget (matches `.comments-drawer` out animation). */
const CLOSE_ANIMATION_MS = 200;

/** Creates a local object URL for the composer preview (null when unsupported). */
function createPreviewUrl(file: File): string | null {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  return URL.createObjectURL(file);
}

/** Revokes a preview URL (idempotent). */
function revokePreviewUrl(url: string | null): void {
  if (url && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

/** Quiet skeleton rows while the first page loads (`.skeleton` system). */
function CommentSkeletonList() {
  return (
    <ul aria-hidden="true" className="comments-list">
      {[0, 1, 2].map((index) => (
        <li className="comments-row" key={index}>
          <div className="skeleton skeleton--circle comments-row__avatar" />
          <div className="comments-row__content">
            <div className="skeleton skeleton--text comments-row__skeleton-line comments-row__skeleton-line--meta" />
            <div className="skeleton skeleton--text comments-row__skeleton-line" />
          </div>
        </li>
      ))}
    </ul>
  );
}

function CommentRow({
  comment,
  canDelete,
  onLike,
  onDelete,
  onOpenImage,
}: {
  comment: Comment;
  canDelete: boolean;
  onLike(): void;
  onDelete(): void;
  onOpenImage(src: string): void;
}) {
  const { t, tp } = useTranslation();
  // Optimistic rows show the local blob until the server URL is known.
  const imageSrc = comment.localImageUrl ?? comment.imageUrl ?? null;

  return (
    <li
      className="comments-row"
      data-comment-id={comment.id}
      data-uploading={comment.imageUploading ? 'true' : undefined}
    >
      <Avatar src={comment.author.avatarUrl} name={comment.author.displayName} size="sm" />
      <div className="comments-row__content">
        <div className="comments-row__meta">
          <span className="comments-row__author">{comment.author.displayName}</span>
          <span className="comments-row__time">{formatTimeAgo(comment.createdAt)}</span>
        </div>
        {comment.body && <p className="comments-row__body">{comment.body}</p>}
        {imageSrc && (
          <button
            type="button"
            className="comments-row__image-btn"
            aria-label={t('comments.a11y.preview_image')}
            onClick={() => onOpenImage(imageSrc)}
          >
            <img className="comments-row__image" src={imageSrc} alt={t('comments.image_alt')} />
            {comment.imageUploading && (
              <span className="comments-row__image-pending">
                <Icon className="comments-row__image-spinner" name="progress_activity" size={18} />
                <span className="sr-only">{t('comments.image_uploading')}</span>
              </span>
            )}
          </button>
        )}
        <div className="comments-row__actions">
          <button
            type="button"
            onClick={onLike}
            aria-label={comment.liked ? t('comments.a11y.unlike') : t('comments.a11y.like')}
            aria-pressed={comment.liked}
            className="comments-row__action"
            data-active={comment.liked ? 'true' : undefined}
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
            <span className="comments-row__replies">{tp('comments.replies', comment.repliesCount)}</span>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={onDelete}
              aria-label={t('comments.a11y.delete')}
              className="comments-row__action comments-row__action--danger"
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
 * an optimistic placeholder (local blob preview, swap to the server URL,
 * rollback + toast on failure), supports author-only deletion, debounced
 * `@`-autocomplete via agent A's user search, and an image picker
 * (compress → presign → PUT → post).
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
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [mentionResults, setMentionResults] = useState<{
    query: string;
    users: UserSearchResult[];
  }>({ query: '', users: [] });
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);

  /**
   * Open/closing phase. Closing keeps the panel mounted for the out
   * animation, then unmounts (timer, with `animationend` as an early signal).
   * The phase follows the `open` prop while rendering — the documented way to
   * adjust state when a prop changes (no effect, so no extra render pass).
   */
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>(open ? 'open' : 'closed');
  const [wasOpen, setWasOpen] = useState(open);

  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setPhase('open');
    } else {
      setPhase((current) => (current === 'open' ? 'closing' : current));
    }
  }

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Latest preview URL for the unmount cleanup. */
  const previewUrlRef = useRef<string | null>(null);

  const debouncedMention = useDebounce(mention?.query ?? '', 300);

  const finishClose = useCallback(() => {
    setPhase((current) => (current === 'closing' ? 'closed' : current));
  }, []);

  // Fallback unmount after the out animation (also fires under reduced motion
  // and in jsdom, where `animationend` never arrives).
  useEffect(() => {
    if (phase !== 'closing') return;
    const timer = setTimeout(finishClose, CLOSE_ANIMATION_MS);
    return () => clearTimeout(timer);
  }, [phase, finishClose]);

  // Dialog focus: the panel itself receives focus when it opens.
  useEffect(() => {
    if (phase === 'open') {
      panelRef.current?.focus();
    }
  }, [phase]);

  // Escape closes the drawer (the textarea keeps its own mention handling and
  // stops propagation while suggestions are visible).
  useEffect(() => {
    if (phase === 'closed') return;
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [phase, onClose]);

  // Revoke the composer preview when the drawer unmounts.
  useEffect(
    () => () => {
      revokePreviewUrl(previewUrlRef.current);
    },
    [],
  );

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

  const clearImage = useCallback(() => {
    revokePreviewUrl(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
    setImageFile(null);
    setUploadPercent(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const handleTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    setText(value);
    const caret = event.target.selectionStart ?? value.length;
    setMention(findMentionQuery(value, caret));
  };

  const handlePost = async () => {
    // Image-only comments are allowed: text is optional when an image is
    // attached (the backend accepts an empty `content` with an image).
    if ((!text.trim() && !imageFile) || posting) return;
    clearError();
    setLocalError(null);

    const posted = await postComment({
      content: text,
      imageFile,
      onUploadProgress: setUploadPercent,
    });
    setUploadPercent(null);

    if (posted) {
      setText('');
      clearImage();
      setMention(null);
      setMentionResults({ query: '', users: [] });
    }
  };

  const handleTextKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && suggestions.length > 0) {
      // Keep Escape while the mention popover is open from closing the drawer.
      event.stopPropagation();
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

    try {
      validateSourceImage(file);
    } catch (caught) {
      setLocalError(commentImageErrorMessage(caught, t));
      return;
    }

    setLocalError(null);
    revokePreviewUrl(previewUrlRef.current);
    const url = createPreviewUrl(file);
    previewUrlRef.current = url;
    setPreviewUrl(url);
    setUploadPercent(null);
    setImageFile(file);
  };

  if (phase === 'closed') return null;

  const visibleError = localError ?? error;

  return (
    <>
      {/* Click-away layer: invisible on desktop, quiet scrim on small screens. */}
      <div
        aria-hidden="true"
        className="comments-backdrop"
        data-state={phase}
        onClick={onClose}
      />

      <aside
        aria-label={t('comments.a11y.drawer')}
        aria-modal="true"
        className="comments-drawer"
        data-state={phase}
        data-video-id={videoId}
        ref={panelRef}
        role="dialog"
        tabIndex={-1}
        onAnimationEnd={phase === 'closing' ? finishClose : undefined}
      >
        <header className="comments-drawer__header">
          <strong className="comments-drawer__title">
            {t('comments.title', { count: formatCount(totalCount) })}
          </strong>
          <button
            type="button"
            onClick={onClose}
            className="icon-btn"
            aria-label={t('comments.a11y.close')}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="comments-drawer__tabs" role="group" aria-label={t('comments.a11y.drawer')}>
          <button
            type="button"
            className="chip chip--md chip--outline chip--interactive"
            aria-pressed={sort === 'new'}
            aria-label={t('comments.a11y.sort_newest')}
            onClick={() => setSort('new')}
          >
            {t('comments.sort.newest')}
          </button>
          <button
            type="button"
            className="chip chip--md chip--outline chip--interactive"
            aria-pressed={sort === 'top'}
            aria-label={t('comments.a11y.sort_top')}
            onClick={() => setSort('top')}
          >
            {t('comments.sort.top')}
          </button>
        </div>

        {visibleError && (
          <p role="alert" className="comments-drawer__error">
            {visibleError}
          </p>
        )}

        <div className="comments-drawer__body custom-scroll">
          {loading ? (
            <div role="status">
              <CommentSkeletonList />
              <span className="sr-only">{t('comments.loading')}</span>
            </div>
          ) : comments.length === 0 ? (
            <div className="empty-state comments-drawer__empty" role="status">
              <Icon className="comments-drawer__empty-icon" name="chat_bubble" size={28} />
              <p className="comments-drawer__empty-text">{t('comments.empty')}</p>
            </div>
          ) : (
            <ul className="comments-list">
              {comments.map((comment) => (
                <CommentRow
                  key={comment.id}
                  comment={comment}
                  canDelete={comment.author.id === currentAuthor.id}
                  onLike={() => void toggleLike(comment.id)}
                  onDelete={() => void deleteComment(comment.id)}
                  onOpenImage={setPreviewImage}
                />
              ))}
            </ul>
          )}

          {!loading && comments.length > 0 && hasMore && (
            <Button
              className="comments-drawer__more"
              disabled={loadingMore}
              fullWidth
              onClick={() => void loadMore()}
              size="sm"
              variant="secondary"
            >
              {loadingMore ? t('comments.loading_more') : t('comments.load_more')}
            </Button>
          )}
        </div>

        <footer className="comments-drawer__composer">
          {suggestions.length > 0 && (
            <ul aria-label={t('comments.a11y.mentions')} className="comments-mentions custom-scroll">
              {suggestions.map((user) => (
                <li key={user.id}>
                  <button
                    type="button"
                    onClick={() => applySuggestion(user)}
                    className="comments-mentions__item"
                  >
                    <Avatar src={user.avatarUrl} name={user.displayName} size="xs" />
                    <span className="comments-mentions__name">{user.displayName}</span>
                    {user.username && (
                      <span className="comments-mentions__handle">@{user.username}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {imageFile && (
            <div className="comments-composer__attachment">
              {previewUrl && (
                <img
                  aria-hidden="true"
                  alt=""
                  className="comments-composer__thumb"
                  src={previewUrl}
                />
              )}
              <span className="comments-composer__file">{imageFile.name}</span>
              {uploadPercent !== null && (
                <span className="comments-composer__percent">{uploadPercent}%</span>
              )}
              <button
                type="button"
                aria-label={t('comments.a11y.remove_image')}
                onClick={clearImage}
                className="icon-btn icon-btn--xs icon-btn--muted"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          )}

          <div className="comments-composer__row">
            <input
              ref={fileInputRef}
              type="file"
              accept={['image/jpeg', 'image/png', 'image/webp'].join(',')}
              aria-label={t('comments.a11y.attach_image')}
              className="hidden"
              onChange={handlePickFile}
            />
            <textarea
              ref={textareaRef}
              value={text}
              onChange={handleTextChange}
              onKeyDown={handleTextKeyDown}
              placeholder={t('comments.placeholder')}
              aria-label={t('comments.a11y.text')}
              rows={2}
              maxLength={2000}
              className="input input--sm textarea comments-composer__input"
            />
            <button
              type="button"
              aria-label={t('comments.a11y.attach_image')}
              onClick={() => fileInputRef.current?.click()}
              className="icon-btn comments-composer__attach"
            >
              <Icon name="image" />
            </button>
            <Button
              disabled={posting || (!text.trim() && !imageFile)}
              onClick={() => void handlePost()}
              aria-label={t('comments.a11y.post')}
              size="md"
            >
              {posting ? t('comments.posting') : t('comments.post')}
            </Button>
          </div>
        </footer>
      </aside>

      {previewImage && (
        <Modal
          closeLabel={t('comments.a11y.close_preview')}
          onClose={() => setPreviewImage(null)}
          open
          size="lg"
          title={t('comments.image_alt')}
        >
          <img
            alt={t('comments.image_alt')}
            className="comments-preview__img"
            src={previewImage}
          />
        </Modal>
      )}
    </>
  );
}

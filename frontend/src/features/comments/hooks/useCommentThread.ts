import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { putFile } from '../../../core/net/putFile';
import { toast } from '../../../core/ui';
import type { I18nContextValue } from '../../../core/i18n';
import type { VideoAuthor } from '../../../core/types';
import { commentsApi } from '../api';
import type { Comment, CommentSort } from '../types';
import { commentImageErrorMessage, prepareCommentImage } from '../utils/commentImage';

/** Page size for the comment list (backend caps at 50, defaults to 20). */
const PAGE_SIZE = 20;

/** Input for posting a comment (text plus an optional image attachment). */
export interface PostCommentInput {
  /** Comment text; may be empty when an image is attached. */
  content: string;
  imageFile?: File | null;
  onUploadProgress?: (percent: number) => void;
}

export interface UseCommentThreadOptions {
  videoId: string;
  /** Whether the drawer is open; loading only happens while open. */
  open: boolean;
  /** Initial comment count from the parent (kept live after operations). */
  initialCount: number;
  /** Author used for the optimistic placeholder while posting. */
  currentAuthor: VideoAuthor;
}

export interface UseCommentThreadResult {
  comments: Comment[];
  totalCount: number;
  sort: CommentSort;
  loading: boolean;
  loadingMore: boolean;
  posting: boolean;
  error: string | null;
  hasMore: boolean;
  setSort(sort: CommentSort): void;
  loadMore(): void;
  /** Posts optimistically (local blob preview) and resolves `true` on success. */
  postComment(input: PostCommentInput): Promise<boolean>;
  /** Optimistically removes a comment; restores it on server failure. */
  deleteComment(commentId: string): Promise<void>;
  /** Optimistically toggles a like; rolls back on server failure. */
  toggleLike(commentId: string): Promise<void>;
  clearError(): void;
}

/** Creates a local object URL for the optimistic preview (null when unsupported). */
function createPreviewUrl(file: File): string | null {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  return URL.createObjectURL(file);
}

/** Revokes a preview URL created by {@link createPreviewUrl} (idempotent). */
function revokePreviewUrl(url: string | null): void {
  if (url && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

/** Turns an API error into a short, user-facing message. */
export function describeError(
  error: { message: string; statusCode: number },
  t: I18nContextValue['t'],
): string {
  let backendMessage = error.message;
  try {
    const parsed = JSON.parse(error.message) as { error?: unknown };
    if (typeof parsed.error === 'string') {
      backendMessage = parsed.error;
    }
  } catch {
    // Not JSON (e.g. proxy error page): keep the raw text.
  }

  if (backendMessage === 'image_rejected') return t('comments.error.image_rejected');
  if (error.statusCode === 0) return t('comments.error.network');
  if (error.statusCode === 401) return t('comments.error.auth');
  if (backendMessage && backendMessage.length <= 200 && !backendMessage.startsWith('<')) {
    return backendMessage;
  }
  return t('comments.error.request', { status: error.statusCode });
}

/**
 * State container for one video's comment thread.
 *
 * Loads pages with keyset cursors (sort `new`/`top`), and applies optimistic
 * updates with rollback for posting, deleting and liking. Server responses
 * always win: successful calls overwrite the optimistic state with the
 * authoritative values.
 *
 * Image posts are optimistic too: the placeholder enters the list immediately
 * with a local object-URL blob (quiet loading state), is swapped to the server
 * `imageUrl` once the upload finished, and is removed again with an error
 * toast when preparation/upload/creation fails.
 */
export function useCommentThread({
  videoId,
  open,
  initialCount,
  currentAuthor,
}: UseCommentThreadOptions): UseCommentThreadResult {
  const [comments, setComments] = useState<Comment[]>([]);
  const [sort, setSort] = useState<CommentSort>('new');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Error messages are stored as resolved strings; `t` is read through a ref
  // so the load effect keeps a stable identity across language switches.
  const { t } = useTranslation();
  const translateRef = useRef(t);
  useEffect(() => {
    translateRef.current = t;
  }, [t]);

  // Live count, derived instead of synced via effects: the parent's prop is
  // the base until a server response provides an authoritative value, and
  // `countDelta` covers in-flight optimistic changes.
  const [serverCount, setServerCount] = useState<number | null>(null);
  const [countDelta, setCountDelta] = useState(0);
  const totalCount = Math.max((serverCount ?? initialCount) + countDelta, 0);

  const commentsRef = useRef<Comment[]>([]);

  /** Single write path: keeps state and the ref mirror in sync. */
  const applyComments = useCallback((updater: (prev: Comment[]) => Comment[]) => {
    setComments((prev) => {
      const next = updater(prev);
      commentsRef.current = next;
      return next;
    });
  }, []);

  // (Re)load whenever the drawer opens, the video changes or the sort flips.
  // The loader is defined inline: state updates happen in the async
  // continuation, and `cancelled` drops the results of superseded runs.
  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      const result = await commentsApi.list(videoId, { sort, limit: PAGE_SIZE });
      if (cancelled) return;
      if (result.ok) {
        applyComments(() => result.data.comments);
        setNextCursor(result.data.nextCursor);
      } else {
        setError(describeError(result.error, translateRef.current));
      }
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [applyComments, open, sort, videoId]);

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !nextCursor) return;
    setLoadingMore(true);
    const result = await commentsApi.list(videoId, {
      sort,
      cursor: nextCursor,
      limit: PAGE_SIZE,
    });
    if (result.ok) {
      applyComments((prev) => [...prev, ...result.data.comments]);
      setNextCursor(result.data.nextCursor);
    } else {
      setError(describeError(result.error, translateRef.current));
    }
    setLoadingMore(false);
  }, [applyComments, loading, loadingMore, nextCursor, sort, videoId]);

  const postComment = useCallback(
    async ({ content, imageFile, onUploadProgress }: PostCommentInput): Promise<boolean> => {
      const trimmed = content.trim();
      // Image-only comments are allowed: text is optional when an image is
      // attached (backend validation of empty bodies is tracked separately).
      if (!trimmed && !imageFile) return false;

      setError(null);
      setPosting(true);

      // Optimistic placeholder with the local blob so the comment (and its
      // attachment) is visible instantly — before any compression/upload.
      const optimisticId = `optimistic-${Date.now()}`;
      const localImageUrl = imageFile ? createPreviewUrl(imageFile) : null;
      const optimistic: Comment = {
        id: optimisticId,
        videoId,
        author: currentAuthor,
        body: trimmed,
        imageUrl: null,
        localImageUrl,
        imageUploading: Boolean(imageFile),
        likeCount: 0,
        liked: false,
        createdAt: new Date().toISOString(),
        parentId: null,
        repliesCount: 0,
      };
      applyComments((prev) => [optimistic, ...prev]);
      setCountDelta((delta) => delta + 1);

      /** Rolls the placeholder back and reports the failure via toast. */
      const fail = (message: string): false => {
        applyComments((prev) => prev.filter((comment) => comment.id !== optimisticId));
        setCountDelta((delta) => delta - 1);
        revokePreviewUrl(localImageUrl);
        toast.error(message);
        return false;
      };

      try {
        let imageUrl: string | undefined;
        if (imageFile) {
          // Compress through the shared pipeline, then presign + raw PUT.
          const prepared = await prepareCommentImage(imageFile);
          const presign = await commentsApi.presignImage({
            contentType: prepared.type || 'image/jpeg',
            fileSize: prepared.size,
          });
          if (!presign.ok) {
            return fail(describeError(presign.error, translateRef.current));
          }
          if (!presign.data.uploadUrl) {
            return fail(translateRef.current('comments.error.image_upload'));
          }

          await putFile(presign.data.uploadUrl, prepared, onUploadProgress);
          imageUrl = presign.data.publicUrl;

          // Upload finished: swap the local blob for the server URL while the
          // create request is still in flight.
          applyComments((prev) =>
            prev.map((comment) =>
              comment.id === optimisticId
                ? { ...comment, imageUrl, localImageUrl: null, imageUploading: false }
                : comment,
            ),
          );
        }

        const result = await commentsApi.create(videoId, { content: trimmed, imageUrl });
        if (result.ok) {
          applyComments((prev) =>
            prev.map((comment) =>
              comment.id === optimisticId ? result.data.comment : comment,
            ),
          );
          setServerCount(result.data.commentCount);
          setCountDelta((delta) => delta - 1);
          revokePreviewUrl(localImageUrl);
          return true;
        }

        // Rollback: drop the placeholder and restore the count.
        logger.warn('useCommentThread', 'Comment post failed, rolled back', {
          videoId,
          statusCode: result.error.statusCode,
        });
        return fail(describeError(result.error, translateRef.current));
      } catch (caught) {
        logger.warn('useCommentThread', 'Comment image pipeline failed, rolled back', {
          videoId,
        });
        return fail(commentImageErrorMessage(caught, translateRef.current));
      } finally {
        setPosting(false);
      }
    },
    [applyComments, currentAuthor, videoId],
  );

  const deleteComment = useCallback(
    async (commentId: string) => {
      const index = commentsRef.current.findIndex((comment) => comment.id === commentId);
      if (index < 0) return;
      const removed = commentsRef.current[index];

      setError(null);
      applyComments((prev) => prev.filter((comment) => comment.id !== commentId));
      setCountDelta((delta) => delta - 1);

      const result = await commentsApi.remove(commentId);
      if (!result.ok) {
        // Rollback: re-insert at the original position.
        applyComments((prev) => {
          const next = [...prev];
          next.splice(Math.min(index, next.length), 0, removed);
          return next;
        });
        setCountDelta((delta) => delta + 1);
        setError(describeError(result.error, translateRef.current));
        logger.warn('useCommentThread', 'Comment delete failed, rolled back', {
          commentId,
          statusCode: result.error.statusCode,
        });
      } else {
        revokePreviewUrl(removed.localImageUrl ?? null);
        // Confirm the deletion in the base count (the endpoint returns 204).
        setServerCount((prev) => Math.max((prev ?? initialCount) - 1, 0));
        setCountDelta((delta) => delta + 1);
      }
    },
    [applyComments, initialCount],
  );

  const toggleLike = useCallback(
    async (commentId: string) => {
      const target = commentsRef.current.find((comment) => comment.id === commentId);
      if (!target || target.id.startsWith('optimistic-')) return;

      const wasLiked = target.liked;
      applyComments((prev) =>
        prev.map((comment) =>
          comment.id === commentId
            ? {
                ...comment,
                liked: !wasLiked,
                likeCount: Math.max(comment.likeCount + (wasLiked ? -1 : 1), 0),
              }
            : comment,
        ),
      );

      const result = wasLiked
        ? await commentsApi.unlike(commentId)
        : await commentsApi.like(commentId);

      if (result.ok) {
        applyComments((prev) =>
          prev.map((comment) =>
            comment.id === commentId
              ? { ...comment, liked: result.data.liked, likeCount: result.data.likeCount }
              : comment,
          ),
        );
      } else {
        applyComments((prev) =>
          prev.map((comment) =>
            comment.id === commentId
              ? { ...comment, liked: wasLiked, likeCount: target.likeCount }
              : comment,
          ),
        );
        setError(describeError(result.error, translateRef.current));
        logger.warn('useCommentThread', 'Comment like failed, rolled back', {
          commentId,
          statusCode: result.error.statusCode,
        });
      }
    },
    [applyComments],
  );

  return {
    comments,
    totalCount,
    sort,
    loading,
    loadingMore,
    posting,
    error,
    hasMore: nextCursor !== null,
    setSort,
    loadMore,
    postComment,
    deleteComment,
    toggleLike,
    clearError: useCallback(() => setError(null), []),
  };
}

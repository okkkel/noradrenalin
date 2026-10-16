import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import type { CommentData } from '../../../core/types';
import { formatTimeAgo } from '../../../core/utils/format';
import { logger } from '../../../core/logger';

interface UseCommentsOptions {
  /** Initial comments (e.g., from server) */
  initialComments?: CommentData[];
  /** Maximum comments to keep in memory */
  maxComments?: number;
  /** Current user ID for "You" badge */
  currentUserId?: string;
}

interface UseCommentsReturn {
  /** All comments (pinned + regular + user) */
  comments: CommentData[];
  /** Pinned/author comment (first comment) */
  pinnedComment: CommentData | null;
  /** Regular comments (excluding pinned and user) */
  regularComments: CommentData[];
  /** User's own comments */
  userComments: CommentData[];
  /** Total comment count */
  totalCount: number;
  /** Whether comments are loading */
  loading: boolean;
  /** Error message if any */
  error: string | null;
  /** Add a new comment */
  addComment: (text: string, author?: Partial<CommentData['author']>) => CommentData | null;
  /** Like/unlike a comment */
  toggleLike: (commentId: string) => void;
  /** Reply to a comment (placeholder) */
  replyToComment: (commentId: string) => void;
  /** Delete a comment (only user's own) */
  deleteComment: (commentId: string) => boolean;
  /** Set comments from server */
  setComments: (comments: CommentData[]) => void;
  /** Set loading state */
  setLoading: (loading: boolean) => void;
  /** Set error state */
  setError: (error: string | null) => void;
  /** Refresh comments from server */
  refresh: () => Promise<void>;
}

/**
 * Hook for managing comments state
 */
export function useComments(options: UseCommentsOptions = {}): UseCommentsReturn {
  const { initialComments = [], maxComments = 100, currentUserId } = options;

  const [comments, setCommentsState] = useState<CommentData[]>(initialComments);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshRef = useRef<() => Promise<void>>(async () => {});

  // Separate comments into categories
  const { pinnedComment, regularComments, userComments } = useMemo(() => {
    const pinned = comments.find((c) => c.isAuthor && !c.id.startsWith('comment-')) ?? null;
    const user = comments.filter((c) => c.id.startsWith('comment-') && c.author.id === currentUserId);
    const regular = comments.filter(
      (c) => c !== pinned && !c.id.startsWith('comment-') && c.author.id !== currentUserId
    );
    return { pinnedComment: pinned, regularComments: regular, userComments: user };
  }, [comments, currentUserId]);

  const totalCount = comments.length;

  const addComment = useCallback(
    (text: string, author?: Partial<CommentData['author']>): CommentData | null => {
      const trimmed = text.trim();
      if (!trimmed) return null;

      const defaultAuthor: CommentData['author'] = {
        id: currentUserId ?? 'current-user',
        username: 'you',
        displayName: 'You',
        avatarUrl: null,
        isVerified: false,
        ...author,
      };

      const newComment: CommentData = {
        id: `comment-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        author: defaultAuthor,
        text: trimmed,
        timestamp: new Date().toISOString(),
        likesCount: 0,
        isLiked: false,
        isAuthor: true,
        repliesCount: 0,
      };

      setCommentsState((prev) => {
        const updated = [newComment, ...prev];
        return updated.slice(0, maxComments);
      });

      return newComment;
    },
    [currentUserId, maxComments]
  );

  const toggleLike = useCallback((commentId: string) => {
    setCommentsState((prev) =>
      prev.map((comment) =>
        comment.id === commentId
          ? {
              ...comment,
              likesCount: comment.isLiked ? comment.likesCount - 1 : comment.likesCount + 1,
              isLiked: !comment.isLiked,
            }
          : comment
      )
    );
  }, []);

  const replyToComment = useCallback((commentId: string) => {
    // Placeholder for reply functionality
    logger.debug('[Swipe] useComments', 'Reply to comment (placeholder)', { commentId });
  }, []);

  const deleteComment = useCallback((commentId: string): boolean => {
    const comment = comments.find((c) => c.id === commentId);
    if (!comment || comment.author.id !== currentUserId) {
      return false;
    }
    setCommentsState((prev) => prev.filter((c) => c.id !== commentId));
    return true;
  }, [comments, currentUserId]);

  const setComments = useCallback((newComments: CommentData[]) => {
    setCommentsState(newComments.slice(0, maxComments));
  }, [maxComments]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await refreshRef.current();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh comments');
    } finally {
      setLoading(false);
    }
  }, []);

  // Allow external refresh function to be set
  useEffect(() => {
    return () => {
      refreshRef.current = async () => {};
    };
  }, []);

  return {
    comments,
    pinnedComment,
    regularComments,
    userComments,
    totalCount,
    loading,
    error,
    addComment,
    toggleLike,
    replyToComment,
    deleteComment,
    setComments,
    setLoading,
    setError,
    refresh,
  };
}

/**
 * Hook for formatting comment timestamps
 */
export function useCommentFormatter() {
  return {
    formatTimeAgo,
    formatTimestamp: (dateString: string) => {
      const date = new Date(dateString);
      return date.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    },
  };
}
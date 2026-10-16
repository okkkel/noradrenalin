import { useCallback, useEffect, useRef } from 'react';
import type { Video } from '../../../core/types';
import { useFeedContext } from '../state/useFeedContext';
import { feedService } from '../api/feedService';
import { FEED_BATCH_SIZE, FEED_PREFETCH_THRESHOLD } from '../../../constants/feed';

/**
 * Custom hook for managing the video feed state and pagination.
 *
 * Provides:
 * - `videos`: Array of loaded video items.
 * - `currentIndex`: Index of the currently displayed video.
 * - `isLoading`: True during initial load.
 * - `isFetchingMore`: True when fetching additional pages.
 * - `error`: Error message if loading failed.
 * - `hasMore`: Whether more videos are available.
 * - `loadMore()`: Manually trigger loading the next page.
 * - `goToNext()`: Advance to next video, auto-prefetching when near end.
 * - `goToPrevious()`: Go back to previous video.
 * - `refresh()`: Reset and reload from the beginning.
 *
 * Implements cursor-based pagination with automatic prefetching when the user
 * approaches the end of the loaded videos (threshold: FEED_PREFETCH_THRESHOLD).
 */
export function useFeed(): {
  videos: Video[];
  currentIndex: number;
  isLoading: boolean;
  isFetchingMore: boolean;
  error: string | null;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  goToNext: () => void;
  goToPrevious: () => void;
  refresh: () => Promise<void>;
} {
  const {
    videos,
    currentIndex,
    isLoading,
    isFetchingMore,
    error,
    hasMore,
    appendVideos,
    setCurrentIndex,
    setLoading,
    setFetchingMore,
    setError,
    setHasMore,
    reset,
  } = useFeedContext();

  const nextCursorRef = useRef<string | null>(null);
  const isFetchingRef = useRef(false);

  const loadMore = useCallback(async (): Promise<void> => {
    if (isFetchingRef.current || !hasMore) {
      return;
    }

    isFetchingRef.current = true;
    const isInitial = videos.length === 0;

    if (isInitial) {
      setLoading(true);
    } else {
      setFetchingMore(true);
    }
    setError(null);

    try {
      const response = await feedService.loadBatch(nextCursorRef.current, FEED_BATCH_SIZE);
      nextCursorRef.current = response.nextCursor;
      appendVideos(response.videos);
      setHasMore(response.nextCursor !== null && response.videos.length > 0);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load feed';
      setError(message);
    } finally {
      setLoading(false);
      setFetchingMore(false);
      isFetchingRef.current = false;
    }
  }, [hasMore, videos.length, setLoading, setFetchingMore, setError, appendVideos, setHasMore]);

  // Load the initial batch when the feed is empty.
  useEffect(() => {
    if (videos.length === 0 && !isLoading && !isFetchingRef.current) {
      void loadMore();
    }
  }, [videos.length, isLoading, loadMore]);

  const goToNext = useCallback((): void => {
    if (videos.length === 0) return;
    const nextIdx = Math.min(currentIndex + 1, videos.length - 1);
    setCurrentIndex(nextIdx);

    // Prefetch automatically as the user approaches the end of the loaded feed.
    const remainingVideos = videos.length - (nextIdx + 1);
    if (remainingVideos <= FEED_PREFETCH_THRESHOLD && hasMore && !isFetchingRef.current) {
      void loadMore();
    }
  }, [currentIndex, videos.length, setCurrentIndex, hasMore, loadMore]);

  const goToPrevious = useCallback((): void => {
    if (videos.length === 0) return;
    const prevIdx = Math.max(0, currentIndex - 1);
    setCurrentIndex(prevIdx);
  }, [currentIndex, videos.length, setCurrentIndex]);

  const refresh = useCallback(async (): Promise<void> => {
    nextCursorRef.current = null;
    reset();
    isFetchingRef.current = false;
    await loadMore();
  }, [reset, loadMore]);

  return {
    videos,
    currentIndex,
    isLoading,
    isFetchingMore,
    error,
    hasMore,
    loadMore,
    goToNext,
    goToPrevious,
    refresh,
  };
}

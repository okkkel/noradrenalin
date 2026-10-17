import { useCallback, useEffect, useRef } from 'react';
import type { Video } from '../../../core/types';
import { useTranslation } from '../../../core/i18n';
import { useFeedContext } from '../state/useFeedContext';
import { feedService } from '../api/feedService';
import type { FeedMode } from '../api/feed';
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
 * - `setCurrentIndex(index)`: Set the visible video (scroll-snap settling).
 * - `refresh()`: Reset and reload from the beginning.
 *
 * Implements cursor-based pagination with automatic prefetching when the user
 * approaches the end of the loaded videos (threshold: FEED_PREFETCH_THRESHOLD).
 *
 * `mode` selects the ranking (`foryou` score feed or `following` filter).
 * Changing the mode resets the feed and discards in-flight responses of the
 * previous mode via a generation counter.
 */
export function useFeed(mode: FeedMode = 'foryou'): {
  videos: Video[];
  currentIndex: number;
  isLoading: boolean;
  isFetchingMore: boolean;
  error: string | null;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  goToNext: () => void;
  goToPrevious: () => void;
  /** Sets the visible index directly (e.g. from scroll-snap settling). */
  setCurrentIndex: (index: number) => void;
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
  const generationRef = useRef(0);
  const previousModeRef = useRef(mode);

  // The translate function is read through a ref: `loadMore` is a dependency
  // of the initial-load effect, so its identity must not change when the i18n
  // bundle arrives (or the feed would reload).
  const { t } = useTranslation();
  const translateRef = useRef(t);
  useEffect(() => {
    translateRef.current = t;
  }, [t]);

  const loadMore = useCallback(async (): Promise<void> => {
    if (isFetchingRef.current || !hasMore) {
      return;
    }

    isFetchingRef.current = true;
    const generation = generationRef.current;
    const isInitial = videos.length === 0;

    if (isInitial) {
      setLoading(true);
    } else {
      setFetchingMore(true);
    }
    setError(null);

    try {
      const response = await feedService.loadBatch(nextCursorRef.current, FEED_BATCH_SIZE, mode);
      if (generation !== generationRef.current) {
        return;
      }
      nextCursorRef.current = response.nextCursor;
      appendVideos(response.videos);
      setHasMore(response.nextCursor !== null && response.videos.length > 0);
    } catch (err) {
      if (generation !== generationRef.current) {
        return;
      }
      const message = err instanceof Error ? err.message : translateRef.current('feed.error.load');
      setError(message);
    } finally {
      if (generation === generationRef.current) {
        setLoading(false);
        setFetchingMore(false);
        isFetchingRef.current = false;
      }
    }
  }, [hasMore, videos.length, mode, setLoading, setFetchingMore, setError, appendVideos, setHasMore]);

  // Mode switch: drop the state of the previous mode and reload from scratch.
  useEffect(() => {
    if (previousModeRef.current === mode) {
      return;
    }
    previousModeRef.current = mode;
    generationRef.current += 1;
    nextCursorRef.current = null;
    isFetchingRef.current = false;
    reset();
  }, [mode, reset]);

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
    generationRef.current += 1;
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
    setCurrentIndex,
    refresh,
  };
}

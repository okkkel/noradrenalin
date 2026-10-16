import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../../../core/i18n';
import type { Video } from '../../../core/types';
import type { VideoListPage } from '../api/profileService';

export type VideoListStatus = 'idle' | 'loading' | 'error' | 'ready';

export interface UseVideoListReturn {
  /** Accumulated videos across all loaded pages */
  videos: Video[];
  /** Lifecycle status of the list */
  status: VideoListStatus;
  /** Error message of the last failed page load */
  error: string | null;
  /** Whether another page is available */
  hasMore: boolean;
  /** Loads the first (or next) page; no-op while a request is in flight */
  loadMore: () => Promise<void>;
  /** Restarts from the first page after an error */
  retry: () => Promise<void>;
}

/**
 * Cursor-paginated video list (liked/saved tabs).
 *
 * `load` receives the cursor of the previous page (`null` for the first page)
 * and resolves one page. The latest `load` is always used through a ref, so
 * callers do not need to memoize the fetcher.
 */
export function useVideoList(
  load: (cursor: string | null) => Promise<VideoListPage>,
): UseVideoListReturn {
  const [videos, setVideos] = useState<Video[]>([]);
  const [status, setStatus] = useState<VideoListStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  // Latest translator for fallback copy (see `useProfile` for the rationale).
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const loadRef = useRef(load);
  const cursorRef = useRef<string | null>(null);
  const startedRef = useRef(false);
  const inFlightRef = useRef(false);

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  const loadMore = useCallback(async () => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;

    const firstPage = !startedRef.current;
    setStatus('loading');
    setError(null);

    try {
      const page = await loadRef.current(firstPage ? null : cursorRef.current);
      setVideos((previous) => {
        if (firstPage) {
          return page.videos;
        }
        const known = new Set(previous.map((video) => video.id));
        return [...previous, ...page.videos.filter((video) => !known.has(video.id))];
      });
      cursorRef.current = page.nextCursor;
      setHasMore(page.nextCursor !== null);
      startedRef.current = true;
      setStatus('ready');
    } catch (err) {
      const message = err instanceof Error ? err.message : tRef.current('profile.error.videos');
      setError(message);
      setStatus('error');
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  const retry = useCallback(async () => {
    startedRef.current = false;
    cursorRef.current = null;
    await loadMore();
  }, [loadMore]);

  return { videos, status, error, hasMore, loadMore, retry };
}

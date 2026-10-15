import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { contentApi, type TrendItem } from '../api/content';
import type { Video } from '../../../core/types';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { logger } from '../../../core/logger';
import { useDebounce } from '../../../core/utils/hooks/useDebounce';
import { formatDuration, formatCount } from '../../../core/utils/format';

const MIN_SEARCH_LENGTH = 2;
const PAGE_SIZE = 20;

/** Appends a page without duplicating videos that are already loaded. */
function mergeUnique(previous: Video[], next: Video[]): Video[] {
  const known = new Set(previous.map((video) => video.id));
  return [...previous, ...next.filter((video) => !known.has(video.id))];
}

/**
 * Discover page: debounced server-side search, trending tag chips and the
 * score-ranked grid with cursor pagination. Card clicks open the video deep
 * link `/video/:id`.
 */
export function DiscoverPage() {
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounce(query, 300);
  const searchTerm = debouncedQuery.trim();
  const isSearching = searchTerm.length >= MIN_SEARCH_LENGTH;
  const effectiveTerm = isSearching ? searchTerm : '';

  const [videos, setVideos] = useState<Video[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trends, setTrends] = useState<TrendItem[]>([]);
  const requestIdRef = useRef(0);

  const loadFirstPage = useCallback(async (term: string | null): Promise<void> => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setIsLoading(true);
    setError(null);
    try {
      const response = term
        ? await contentApi.search(term, null, PAGE_SIZE)
        : await contentApi.browse(null, PAGE_SIZE);
      if (requestId !== requestIdRef.current) {
        return;
      }
      setVideos(response.videos);
      setNextCursor(response.nextCursor);
    } catch (reason) {
      if (requestId !== requestIdRef.current) {
        return;
      }
      setVideos([]);
      setNextCursor(null);
      setError(reason instanceof Error ? reason.message : 'Could not load videos');
      logger.warn('[Swipe] DiscoverPage', 'Failed to load discover videos', reason);
    } finally {
      if (requestId === requestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  // Trending tags: loaded once on mount.
  useEffect(() => {
    void contentApi
      .trends()
      .then((response) => setTrends(response.trends))
      .catch((reason) => {
        logger.warn('[Swipe] DiscoverPage', 'Failed to load trends', reason);
      });
  }, []);

  // Reload the first page when the effective (debounced) source changes.
  // Deferred to a microtask so the synchronous setState at the start of
  // `loadFirstPage` does not run directly inside the effect body.
  useEffect(() => {
    void Promise.resolve().then(() =>
      loadFirstPage(effectiveTerm === '' ? null : effectiveTerm)
    );
  }, [effectiveTerm, loadFirstPage]);

  const loadMore = useCallback(async (): Promise<void> => {
    if (!nextCursor || isLoadingMore) {
      return;
    }
    const requestId = requestIdRef.current;
    setIsLoadingMore(true);
    try {
      const response = isSearching
        ? await contentApi.search(searchTerm, nextCursor, PAGE_SIZE)
        : await contentApi.browse(nextCursor, PAGE_SIZE);
      if (requestId !== requestIdRef.current) {
        return;
      }
      setVideos((prev) => mergeUnique(prev, response.videos));
      setNextCursor(response.nextCursor);
    } catch (reason) {
      if (requestId === requestIdRef.current) {
        logger.warn('[Swipe] DiscoverPage', 'Failed to load more videos', reason);
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setIsLoadingMore(false);
      }
    }
  }, [nextCursor, isLoadingMore, isSearching, searchTerm]);

  const handleCardClick = (video: Video) => {
    navigate(`/video/${video.id}`);
  };

  return (
    <section className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <div className="mb-8">
        <h1 className="text-heading-lg text-text-primary font-semibold">Discover</h1>
        <p className="text-body-sm text-text-secondary mt-1">Trending videos, creators, and sounds</p>
      </div>

      {/* Search */}
      <label className="relative block mb-6">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 material-symbols-outlined text-text-secondary">
          search
        </span>
        <input
          aria-label="Search videos"
          placeholder="Search videos, tags, creators"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full h-11 pl-11 pr-3 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-xl focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent placeholder:text-text-secondary"
        />
      </label>

      {/* Trending tag chips (server-side trends) */}
      {!isSearching && trends.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-8" role="list" aria-label="Trending tags">
          {trends.map((trend) => (
            <button
              key={trend.tag}
              role="listitem"
              type="button"
              onClick={() => setQuery(trend.tag)}
              className="flex items-center gap-2 whitespace-nowrap px-4 py-2 text-body-sm font-medium rounded-full border border-border-default bg-surface-high text-text-secondary hover:border-border-strong hover:text-text-primary transition-all duration-fast"
            >
              #{trend.tag}
              <span className="text-caption-xs text-text-secondary">{formatCount(trend.viewCount)} views</span>
            </button>
          ))}
        </div>
      )}

      {isSearching && (
        <h2 className="text-body-md font-semibold text-text-primary mb-4">
          Results for “{searchTerm}”
        </h2>
      )}

      {error && (
        <p className="mb-6 text-body-sm text-error" role="alert">
          {error}
        </p>
      )}
      {isLoading && (
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>Loading videos...</p>
        </div>
      )}
      {!isLoading && !error && videos.length === 0 && (
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>{isSearching ? `No videos found for “${searchTerm}”.` : 'No ready videos yet.'}</p>
        </div>
      )}

      <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {videos.map((video) => (
          <button
            className="group relative overflow-hidden rounded-xl border border-border-subtle bg-surface transition-all duration-fast hover:border-border-strong hover:-translate-y-0.5"
            key={video.id}
            onClick={() => handleCardClick(video)}
            aria-label={`Watch ${video.title}`}
            type="button"
          >
            <article className="relative">
              <div className="relative aspect-card bg-surface-low overflow-hidden">
                <VideoPlayer className="w-full h-full" paused video={video} />
                <span className="absolute top-2 left-2 z-10 px-2 py-0.5 text-caption-xs font-medium text-text-primary bg-black/50 backdrop-blur-sm rounded-full">
                  {video.tags[0] ? `#${video.tags[0]}` : 'Trending'}
                </span>
                {video.status === 'live' && (
                  <span className="absolute top-2 right-2 z-10 flex items-center gap-1 px-2 py-0.5 text-caption-xs font-medium text-primary bg-primary/20 border border-primary/30 rounded-full">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" aria-hidden="true" />
                    Live
                  </span>
                )}
                <span className="absolute bottom-2 right-2 px-1.5 py-0.5 text-caption-xs font-medium text-text-primary bg-black/60 rounded">
                  {formatDuration(video.durationSeconds)}
                </span>
                <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                  <span className="material-symbols-outlined text-4xl text-text-primary drop-shadow-lg">play_circle</span>
                </div>
              </div>
              <div className="p-3 gap-1">
                <strong className="block truncate text-body-sm text-text-primary font-medium">{video.title}</strong>
                <span className="block truncate text-caption-sm text-text-secondary">@{video.author.username ?? video.author.displayName.toLowerCase().replace(/\s+/g, '.')}</span>
                <div className="flex items-center justify-between mt-2 pt-2 border-t border-border-subtle">
                  <span className="flex items-center gap-1 text-caption-xs text-text-secondary">
                    <span className="material-symbols-outlined text-base">play_arrow</span>
                    {video.viewsCount?.toLocaleString() ?? 0}
                  </span>
                  <span className="text-caption-xs font-medium text-primary">#{video.tags[0] ?? 'trending'}</span>
                </div>
              </div>
            </article>
          </button>
        ))}
      </div>

      {nextCursor && !isLoading && (
        <div className="flex justify-center mt-8">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={isLoadingMore}
            className="px-6 py-2.5 text-body-sm font-semibold rounded-xl border border-primary text-primary hover:bg-primary-muted transition-colors disabled:opacity-60"
          >
            {isLoadingMore ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </section>
  );
}

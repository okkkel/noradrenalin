import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { contentApi, type TrendItem } from '../api/content';
import type { Video } from '../../../core/types';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { useTranslation } from '../../../core/i18n';
import { Icon } from '../../../core/ui';
import { logger } from '../../../core/logger';
import { useDebounce } from '../../../core/utils/hooks/useDebounce';
import { formatDuration, formatCount } from '../../../core/utils/format';

const MIN_SEARCH_LENGTH = 2;
const PAGE_SIZE = 20;
const SKELETON_CARDS = 8;

/** Appends a page without duplicating videos that are already loaded. */
function mergeUnique(previous: Video[], next: Video[]): Video[] {
  const known = new Set(previous.map((video) => video.id));
  return [...previous, ...next.filter((video) => !known.has(video.id))];
}

/**
 * Discover page: debounced server-side search, trending tag chips and the
 * score-ranked grid with cursor pagination.
 *
 * The search term is URL-driven (`/discover?q=…`) — the sidebar search and
 * deep links land here with the query pre-filled, and submitting the form
 * updates the URL (browser back returns to the previous search).
 */
export function DiscoverPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useTranslation();
  const urlQuery = searchParams.get('q') ?? '';

  const [query, setQuery] = useState(urlQuery);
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

  // `loadFirstPage` is an effect dependency; reading `t` through a ref keeps
  // its identity stable so a language switch does not refetch the grid.
  const translateRef = useRef(t);
  useEffect(() => {
    translateRef.current = t;
  }, [t]);

  // External URL changes (sidebar search, deep links) update the input.
  // Deferred to a microtask so the synchronous setState does not run directly
  // inside the effect body.
  useEffect(() => {
    void Promise.resolve().then(() =>
      setQuery((previous) => (previous === urlQuery ? previous : urlQuery))
    );
  }, [urlQuery]);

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
      setError(
        reason instanceof Error ? reason.message : translateRef.current('discover.error.load'),
      );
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

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = query.trim();
    if (next === urlQuery.trim()) return;
    setSearchParams(next ? { q: next } : {});
  };

  const handleCardClick = (video: Video) => {
    navigate(`/video/${video.id}`);
  };

  return (
    <section className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <div className="mb-8">
        <h1 className="text-heading-lg text-text-primary font-semibold">{t('nav.discover')}</h1>
        <p className="text-body-sm text-text-secondary mt-1">{t('discover.subtitle')}</p>
      </div>

      {/* Search */}
      <form className="relative mb-6 block" onSubmit={handleSubmit} role="search">
        <Icon
          name="search"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary"
        />
        <input
          aria-label={t('discover.search.a11y')}
          placeholder={t('discover.search.placeholder')}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full h-10 pl-10 pr-3 text-body-sm text-text-primary bg-surface-raised border border-hairline rounded-lg focus:border-primary focus:outline-none placeholder:text-text-secondary"
        />
      </form>

      {/* Trending tag chips (server-side trends) */}
      {!isSearching && trends.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-8" role="list" aria-label={t('discover.trending_tags')}>
          {trends.map((trend) => (
            <button
              key={trend.tag}
              role="listitem"
              type="button"
              onClick={() => setQuery(trend.tag)}
              className="flex h-8 items-center gap-2 whitespace-nowrap rounded-lg border border-hairline bg-surface-raised px-3 text-body-sm font-medium text-text-secondary transition-colors duration-fast hover:border-hairline-strong hover:text-text-primary"
            >
              #{trend.tag}
              <span className="text-caption-xs text-text-muted">
                {t('discover.trend.views', { count: formatCount(trend.viewCount) })}
              </span>
            </button>
          ))}
        </div>
      )}

      {isSearching && (
        <h2 className="text-body-md font-semibold text-text-primary mb-4">
          {t('discover.results', { term: searchTerm })}
        </h2>
      )}

      {error && (
        <p className="mb-6 text-body-sm text-error" role="alert">
          {error}
        </p>
      )}

      {isLoading ? (
        <div aria-hidden="true" className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: SKELETON_CARDS }).map((_, index) => (
            <div
              className="animate-pulse overflow-hidden rounded-lg border border-hairline bg-surface-raised"
              key={index}
            >
              <div className="aspect-card bg-surface-low" />
              <div className="space-y-2 p-3">
                <div className="h-3 w-3/4 rounded-full bg-surface-low" />
                <div className="h-3 w-1/2 rounded-full bg-surface-low" />
              </div>
            </div>
          ))}
        </div>
      ) : !error && videos.length === 0 ? (
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>
            {isSearching
              ? t('discover.empty.search', { term: searchTerm })
              : t('discover.empty.ready')}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {videos.map((video) => (
            <button
              className="group relative overflow-hidden rounded-lg border border-hairline bg-surface-raised transition-all duration-fast hover:border-hairline-strong hover:bg-surface-elevated"
              key={video.id}
              onClick={() => handleCardClick(video)}
              aria-label={t('discover.a11y.watch', { title: video.title })}
              type="button"
            >
              <article className="relative">
                <div className="relative aspect-card bg-surface-low overflow-hidden">
                  <VideoPlayer className="w-full h-full" paused video={video} />
                  <span className="absolute top-2 left-2 z-10 px-2 py-0.5 text-caption-xs font-medium text-text-primary bg-black/50 backdrop-blur-sm rounded-lg">
                    {video.tags[0] ? `#${video.tags[0]}` : t('discover.trending')}
                  </span>
                  {video.status === 'live' && (
                    <span className="absolute top-2 right-2 z-10 flex items-center gap-1 px-2 py-0.5 text-caption-xs font-medium text-primary bg-primary/20 border border-primary/30 rounded-lg">
                      <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" aria-hidden="true" />
                      {t('nav.live')}
                    </span>
                  )}
                  <span className="absolute bottom-2 right-2 px-1.5 py-0.5 text-caption-xs font-medium text-text-primary bg-black/60 rounded">
                    {formatDuration(video.durationSeconds)}
                  </span>
                  <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                    <Icon name="play_circle" size={36} className="text-text-primary" />
                  </div>
                </div>
                <div className="p-3 gap-1">
                  <strong className="block truncate text-body-sm text-text-primary font-medium">{video.title}</strong>
                  <span className="block truncate text-caption-sm text-text-secondary">@{video.author.username ?? video.author.displayName.toLowerCase().replace(/\s+/g, '.')}</span>
                  <div className="flex items-center justify-between mt-2 pt-2 border-t border-hairline">
                    <span className="flex items-center gap-1 text-caption-xs text-text-secondary">
                      <Icon name="play_arrow" size={16} />
                      {video.viewsCount?.toLocaleString() ?? 0}
                    </span>
                    <span className="text-caption-xs font-medium text-primary">
                      #{video.tags[0] ?? t('discover.tag_fallback')}
                    </span>
                  </div>
                </div>
              </article>
            </button>
          ))}
        </div>
      )}

      {nextCursor && !isLoading && (
        <div className="flex justify-center mt-8">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={isLoadingMore}
            className="px-6 py-2.5 text-body-sm font-semibold rounded-lg border border-primary text-primary hover:bg-primary-muted transition-colors disabled:opacity-60"
          >
            {isLoadingMore ? t('discover.loading') : t('discover.load_more')}
          </button>
        </div>
      )}
    </section>
  );
}

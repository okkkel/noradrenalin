import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { contentApi, type TrendItem } from '../api/content';
import type { Video } from '../../../core/types';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { useTranslation } from '../../../core/i18n';
import { CountBadge, Icon, OverlayBadge, VideoCard } from '../../../core/ui';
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
            <div className="skeleton-card" key={index}>
              <div className="skeleton skeleton--thumb" />
              <div className="space-y-2 p-3">
                <div className="skeleton skeleton--text w-3/4" />
                <div className="skeleton skeleton--text w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : !error && videos.length === 0 ? (
        <div className="empty-state">
          <p>
            {isSearching
              ? t('discover.empty.search', { term: searchTerm })
              : t('discover.empty.ready')}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {videos.map((video) => (
            <VideoCard
              key={video.id}
              onClick={() => handleCardClick(video)}
              ariaLabel={t('discover.a11y.watch', { title: video.title })}
              thumbnail={<VideoPlayer className="video-card__media" paused video={video} />}
              badgeTopLeft={
                <OverlayBadge position="top-left" tone="tag">
                  {video.tags[0] ? `#${video.tags[0]}` : t('discover.trending')}
                </OverlayBadge>
              }
              badgeTopRight={
                video.status === 'live' ? (
                  <OverlayBadge position="top-right" tone="live" pip>
                    {t('nav.live')}
                  </OverlayBadge>
                ) : undefined
              }
              badgeBottomRight={
                <OverlayBadge position="bottom-right">
                  {formatDuration(video.durationSeconds)}
                </OverlayBadge>
              }
              playOverlay
              title={video.title}
              handle={`@${video.author.username ?? video.author.displayName.toLowerCase().replace(/\s+/g, '.')}`}
              views={<CountBadge>{video.viewsCount?.toLocaleString() ?? 0}</CountBadge>}
              metaEnd={
                <span className="video-card__tag">
                  #{video.tags[0] ?? t('discover.tag_fallback')}
                </span>
              }
            />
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

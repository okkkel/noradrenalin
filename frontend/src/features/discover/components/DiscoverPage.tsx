import { useEffect, useMemo, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { contentApi } from '../api/content';
import type { Video } from '../../../core/types';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { logger } from '../../../core/logger';
import { formatDuration, extractHashtags, formatHashtag } from '../../../core/utils/format';

const FILTERS = ['For You', 'Comedy', 'Music', 'Gaming', 'Cooking', 'Sports'];

export function DiscoverPage() {
  const navigate = useNavigate();
  const [videos, setVideos] = useState<Video[]>([]);
  const [filter, setFilter] = useState(FILTERS[0]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const loadVideos = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await contentApi.discover();
      setVideos(response);
      logger.debug('[Swipe] DiscoverPage', 'Videos loaded', { count: response.length });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Could not load discover feed';
      setError(message);
      logger.error('[Swipe] DiscoverPage', 'Failed to load videos', reason);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Deferred to a microtask so synchronous setState in `loadVideos`
    // does not run directly inside the effect body.
    void Promise.resolve().then(loadVideos);
  }, [loadVideos]);

  const filteredVideos = useMemo(() => {
    if (filter === FILTERS[0]) return videos;
    const term = filter.toLowerCase();
    return videos.filter((video) => `${video.title} ${video.description ?? ''}`.toLowerCase().includes(term));
  }, [filter, videos]);

  const handleCardClick = (video: Video) => {
    sessionStorage.setItem('swipe:discoverVideoId', video.id);
    navigate('/for-you');
  };

  return (
    <section className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <div className="mb-8">
        <h1 className="text-heading-lg text-text-primary font-semibold">Discover</h1>
        <p className="text-body-sm text-text-secondary mt-1">Trending videos, creators, and sounds</p>
      </div>

      <div className="flex gap-2 mb-6 overflow-x-auto no-scrollbar pb-2" role="tablist" aria-label="Category filters">
        {FILTERS.map((item) => (
          <button
            role="tab"
            aria-selected={filter === item}
            className={`whitespace-nowrap px-4 py-2 text-body-sm font-medium rounded-full border transition-all duration-fast ${
              filter === item
                ? 'bg-primary text-text-inverse border-primary'
                : 'bg-surface bg-surface-high text-text-secondary border-border-default hover:border-border-strong hover:text-text-primary'
            }`}
            key={item}
            onClick={() => setFilter(item)}
            type="button"
          >
            {item}
          </button>
        ))}
      </div>

      {error && (
        <p className="mb-6 text-body-sm text-error" role="alert">{error}</p>
      )}
      {isLoading && (
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>Loading videos...</p>
        </div>
      )}
      {!isLoading && !error && filteredVideos.length === 0 && (
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>{videos.length === 0 ? 'No ready videos yet.' : 'No videos match this category.'}</p>
        </div>
      )}

      <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {filteredVideos.map((video) => (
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
                  {filter !== FILTERS[0] ? filter : (extractHashtags(video.description ?? '')[0] ? formatHashtag(extractHashtags(video.description ?? '')[0]) : 'Trending')}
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
                  <span className="text-caption-xs font-medium text-primary">#{formatHashtag(extractHashtags(video.description ?? '')[0] ?? 'goldenpuppy')}</span>
                </div>
              </div>
            </article>
          </button>
        ))}
      </div>
    </section>
  );
}
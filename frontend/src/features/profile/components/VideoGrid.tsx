import { Link } from 'react-router-dom';
import { useTranslation } from '../../../core/i18n';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { formatDuration } from '../../../core/utils/format';
import type { Video } from '../../../core/types';

export interface VideoGridProps {
  videos: Video[];
}

/** Skeleton placeholder while the first profile video page loads. */
export function VideoGridSkeleton({ cards = 8 }: { cards?: number }) {
  return (
    <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4" aria-hidden="true">
      {Array.from({ length: cards }, (_, index) => (
        <div
          key={index}
          className="overflow-hidden rounded-xl border border-border-subtle bg-surface animate-pulse"
        >
          <div className="aspect-card bg-surface-high" />
          <div className="p-3 space-y-2">
            <div className="h-3 w-3/4 rounded bg-surface-high" />
            <div className="h-3 w-1/2 rounded bg-surface-high" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Card grid of a user's videos (profile tabs).
 *
 * Each card shows a paused stream preview, the first tag, the duration and
 * the view count and links to `/video/:id` (existing feed-card pattern).
 */
export function VideoGrid({ videos }: VideoGridProps) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
      {videos.map((video) => (
        <Link
          key={video.id}
          to={`/video/${video.id}`}
          className="group relative overflow-hidden rounded-xl border border-border-subtle bg-surface transition-all duration-fast hover:border-border-strong hover:-translate-y-0.5"
        >
          <article>
            <div className="relative aspect-card bg-surface-low overflow-hidden">
              <VideoPlayer className="w-full h-full" paused video={video} />
              <span className="absolute top-2 left-2 z-10 px-2 py-0.5 text-caption-xs font-medium text-text-primary bg-black/50 backdrop-blur-sm rounded-full">
                {video.tags[0] ? `#${video.tags[0]}` : t('profile.grid.badge')}
              </span>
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
                <span className="text-caption-xs font-medium text-primary">#{video.tags[0] ?? 'video'}</span>
              </div>
            </div>
          </article>
        </Link>
      ))}
    </div>
  );
}

import { useTranslation } from '../../../core/i18n';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { formatDuration } from '../../../core/utils/format';
import { CountBadge, OverlayBadge, VideoCard } from '../../../core/ui';
import type { Video } from '../../../core/types';

export interface VideoGridProps {
  videos: Video[];
}

/** Skeleton placeholder while the first profile video page loads. */
export function VideoGridSkeleton({ cards = 8 }: { cards?: number }) {
  return (
    <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4" aria-hidden="true">
      {Array.from({ length: cards }, (_, index) => (
        <div key={index} className="skeleton-card">
          <div className="skeleton skeleton--thumb" />
          <div className="p-3 space-y-2">
            <div className="skeleton skeleton--text w-3/4" />
            <div className="skeleton skeleton--text w-1/2" />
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
 * the view count and links to `/video/:id`. Card styling comes from the
 * shared `core/ui/VideoCard` primitive (`.video-card*` classes in index.css).
 */
export function VideoGrid({ videos }: VideoGridProps) {
  const { t } = useTranslation();

  return (
    <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
      {videos.map((video) => (
        <VideoCard
          key={video.id}
          to={`/video/${video.id}`}
          lift
          playOverlay
          thumbAspect="card"
          thumbnail={<VideoPlayer className="video-card__media" paused video={video} />}
          badgeTopLeft={
            <OverlayBadge position="top-left" tone="tag">
              {video.tags[0] ? `#${video.tags[0]}` : t('profile.grid.badge')}
            </OverlayBadge>
          }
          badgeBottomRight={
            <OverlayBadge position="bottom-right">
              {formatDuration(video.durationSeconds)}
            </OverlayBadge>
          }
          title={video.title}
          handle={`@${video.author.username ?? video.author.displayName.toLowerCase().replace(/\s+/g, '.')}`}
          views={<CountBadge>{video.viewsCount?.toLocaleString() ?? 0}</CountBadge>}
          metaEnd={<span className="video-card__tag">#{video.tags[0] ?? 'video'}</span>}
        />
      ))}
    </div>
  );
}

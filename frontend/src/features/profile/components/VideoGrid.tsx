import { useTranslation } from '../../../core/i18n';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { formatDuration } from '../../../core/utils/format';
import { CountBadge, OverlayBadge, VideoCard } from '../../../core/ui';
import type { Video } from '../../../core/types';

export interface VideoGridProps {
  videos: Video[];
}

/** Shared grid track: 2 columns on mobile up to 4 on desktop. */
const gridClass = 'grid gap-3 grid-cols-2 md:gap-4 md:grid-cols-3 lg:grid-cols-4';

/** Skeleton placeholder while the first profile video page loads. */
export function VideoGridSkeleton({ cards = 8 }: { cards?: number }) {
  return (
    <div className={gridClass} aria-hidden="true">
      {Array.from({ length: cards }, (_, index) => (
        <div key={index} className="skeleton-card">
          <div className="skeleton skeleton--thumb-video" />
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
 * Each 9:16 tile shows a paused stream preview; the duration sits bottom
 * right, the view count (play icon) bottom left — both as overlay badges.
 * The body carries title, @handle and the first hashtag. Styling comes from
 * the shared `core/ui/VideoCard` primitive (`.video-card*` in index.css).
 */
export function VideoGrid({ videos }: VideoGridProps) {
  const { t } = useTranslation();

  return (
    <div className={gridClass}>
      {videos.map((video) => (
        <VideoCard
          key={video.id}
          to={`/video/${video.id}`}
          lift
          playOverlay
          thumbAspect="video"
          thumbnail={<VideoPlayer className="video-card__media" paused video={video} />}
          badgeTopLeft={
            <OverlayBadge position="top-left" tone="tag">
              {video.tags[0] ? `#${video.tags[0]}` : t('profile.grid.badge')}
            </OverlayBadge>
          }
          badgeBottomLeft={
            <CountBadge overlay>{video.viewsCount?.toLocaleString() ?? 0}</CountBadge>
          }
          badgeBottomRight={
            <OverlayBadge position="bottom-right">
              {formatDuration(video.durationSeconds)}
            </OverlayBadge>
          }
          title={video.title}
          handle={`@${video.author.username ?? video.author.displayName.toLowerCase().replace(/\s+/g, '.')}`}
          views={
            video.likesCount !== undefined ? (
              <CountBadge icon="favorite">{video.likesCount.toLocaleString()}</CountBadge>
            ) : undefined
          }
          metaEnd={
            video.tags[0] ? <span className="video-card__tag">#{video.tags[0]}</span> : undefined
          }
        />
      ))}
    </div>
  );
}

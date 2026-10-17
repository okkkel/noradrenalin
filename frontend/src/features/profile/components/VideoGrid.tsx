import { useState } from 'react';
import { useTranslation } from '../../../core/i18n';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { formatDuration } from '../../../core/utils/format';
import { useFinePointer } from '../../../core/utils/hooks/useFinePointer';
import { CountBadge, Icon, OverlayBadge, VideoCard } from '../../../core/ui';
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
 * One grid tile.
 *
 * Resting state is always a real `<img>` thumbnail: no `<video>` element, no
 * stream bytes, no spinner. Missing or broken thumbnails fall back to a quiet
 * gradient plane instead of spinning forever.
 *
 * On fine pointers a hovered tile mounts a muted preview in the very same
 * box (`VideoPlayer` with `active`, reusing its lazy source gating — at most
 * one tile can ever hold a stream). Leaving pauses and tears the source down
 * again; the poster returns. Touch devices keep the poster and plain
 * tap-through to the detail page. A preview error quietly falls back to the
 * poster as well (the detail page owns error handling).
 */
function VideoTile({ video }: { video: Video }) {
  const { t } = useTranslation();
  const finePointer = useFinePointer();
  const [hovered, setHovered] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  const hasPoster = Boolean(video.thumbnailUrl) && !posterFailed;
  const canPreview = Boolean(video.streamUrl && video.streamUrl.trim());
  const previewing = finePointer && hovered && canPreview && !previewFailed;

  return (
    <div
      className="video-tile"
      onMouseEnter={finePointer ? () => setHovered(true) : undefined}
      onMouseLeave={
        finePointer
          ? () => {
              setHovered(false);
              setPreviewFailed(false);
            }
          : undefined
      }
    >
      <VideoCard
        to={`/video/${video.id}`}
        lift
        playOverlay
        thumbAspect="video"
        className={previewing ? 'video-card--previewing' : undefined}
        thumbnail={
          <>
            {hasPoster ? (
              <img
                alt=""
                className="video-card__poster"
                decoding="async"
                loading="lazy"
                src={video.thumbnailUrl ?? undefined}
                onError={() => setPosterFailed(true)}
              />
            ) : (
              <span className="video-card__fallback" aria-hidden="true">
                <Icon name="movie" size={28} />
              </span>
            )}
            {previewing && (
              <VideoPlayer
                active
                className="video-card__preview"
                fit="cover"
                loop
                muted
                paused={false}
                showLoading={false}
                video={video}
                onError={() => setPreviewFailed(true)}
              />
            )}
          </>
        }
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
    </div>
  );
}

/**
 * Card grid of a user's videos (profile tabs Videos/Liked/Saved).
 *
 * Each 9:16 tile shows its thumbnail; the duration sits bottom right, the
 * view count (play icon) bottom left — both as overlay badges. The body
 * carries title, @handle and the first hashtag. Styling comes from the shared
 * `core/ui/VideoCard` primitive (`.video-card*` in index.css).
 */
export function VideoGrid({ videos }: VideoGridProps) {
  return (
    <div className={gridClass}>
      {videos.map((video) => (
        <VideoTile key={video.id} video={video} />
      ))}
    </div>
  );
}

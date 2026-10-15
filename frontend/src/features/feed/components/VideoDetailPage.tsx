import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { videoApi, type VideoStatsResponse } from '../api/videos';
import { ShareMenu, tryNativeShare } from './ShareMenu';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import type { Video } from '../../../core/types';
import { useTelemetry } from '../../../core/telemetry/useTelemetry';
import { InteractionRail } from '../../interactions/components/InteractionRail';
import { CommentsDrawer } from '../../comments/components/CommentsDrawer';
import { FollowButton } from '../../friends/components/FollowButton';
import { logger } from '../../../core/logger';
import { formatDuration, formatTimeAgo, formatCount } from '../../../core/utils/format';

/**
 * Single video view for the deep link `/video/:id`.
 *
 * Loads the video via `GET /api/videos/{id}` (agent B) and renders player,
 * metadata, interaction rail, comments drawer and share sheet. Until agent B
 * is merged the endpoint returns 404 and the page shows a "not found" state.
 */
export function VideoDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { trackView } = useTelemetry();

  const [video, setVideo] = useState<Video | null>(null);
  const [stats, setStats] = useState<VideoStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const currentIdRef = useRef<string | undefined>(id);

  // Keep the current route id available to async share callbacks.
  useEffect(() => {
    currentIdRef.current = id;
  }, [id]);

  const load = useCallback(async () => {
    if (!id) {
      setError('Missing video id');
      setLoading(false);
      return;
    }

    setShareUrl(null);
    setLoading(true);
    setError(null);
    try {
      const fetched = await videoApi.getById(id);
      setVideo(fetched);
      trackView(fetched.id);
      try {
        setStats(await videoApi.getStats(fetched.id));
      } catch (reason) {
        logger.warn('[Swipe] VideoDetailPage', 'Video stats unavailable, using video counters', reason);
      }
    } catch (reason) {
      setVideo(null);
      setError(reason instanceof Error ? reason.message : 'Could not load video');
      logger.warn('[Swipe] VideoDetailPage', 'Failed to load video', reason);
    } finally {
      setLoading(false);
    }
  }, [id, trackView]);

  // Deferred to a microtask so synchronous setState in `load` does not run
  // directly inside the effect body.
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const handleShareResolved = useCallback(
    (resolvedUrl: string) => {
      if (!video) {
        return;
      }
      const url = resolvedUrl || video.shareUrl;
      const sharedVideoId = video.id;

      // Refresh the share counter after the backend persisted the share.
      void videoApi
        .getStats(sharedVideoId)
        .then((fresh) => {
          if (currentIdRef.current === sharedVideoId) {
            setStats(fresh);
          }
        })
        .catch((reason) => {
          logger.warn('[Swipe] VideoDetailPage', 'Failed to refresh stats after share', reason);
        });

      // Native share first; the fallback sheet opens only when it fails.
      void tryNativeShare(url, video.title).then((handled) => {
        if (!handled && currentIdRef.current === sharedVideoId) {
          setShareUrl(url);
        }
      });
    },
    [video]
  );

  const interactionStats = useMemo<VideoStatsResponse>(() => {
    if (stats) {
      return stats;
    }
    return {
      viewCount: video?.viewsCount ?? 0,
      likeCount: video?.likesCount ?? 0,
      dislikeCount: 0,
      shareCount: video?.shareCount ?? 0,
      commentCount: video?.commentCount ?? 0,
      myReaction: null,
    };
  }, [stats, video]);

  if (loading) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>Loading video…</p>
        </div>
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 flex-col items-center justify-center gap-4 text-text-secondary">
          <p>{error ?? 'Video not found.'}</p>
          <Link
            to="/for-you"
            className="px-4 py-2 border border-primary text-primary rounded-xl hover:bg-primary-muted transition-colors"
          >
            Back to feed
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <div className="mb-4">
        <Link
          to="/for-you"
          className="inline-flex items-center gap-1 text-body-sm text-text-secondary hover:text-text-primary transition-colors"
        >
          <span className="material-symbols-outlined text-base">arrow_back</span>
          Back to feed
        </Link>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Player */}
        <div className="relative flex-1 min-w-0">
          <div className="relative aspect-video overflow-hidden rounded-xl border border-border-subtle bg-video-bg">
            <VideoPlayer
              className="w-full h-full"
              paused={paused}
              video={video}
              showLoading={true}
            />
            <button
              aria-label={paused ? 'Play video' : 'Pause video'}
              className="absolute inset-0 flex items-center justify-center text-text-primary/80 opacity-0 hover:opacity-80 transition-opacity pointer-events-auto"
              onClick={() => setPaused((value) => !value)}
              type="button"
            >
              <span className="material-symbols-outlined text-3xl">{paused ? 'play_arrow' : 'pause'}</span>
            </button>
          </div>

          {/* Metadata */}
          <section className="mt-4">
            <h1 className="text-heading-md text-text-primary font-semibold">{video.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Link
                to={`/profile/${video.author.id}`}
                className="text-body-sm font-medium text-text-primary hover:underline"
              >
                @{video.author.username ?? video.author.displayName}
              </Link>
              <FollowButton
                userId={video.author.id}
                initialIsFollowing={video.author.isFollowing ?? false}
                size="sm"
              />
              <span className="text-caption-md text-text-secondary">{formatTimeAgo(video.createdAt)}</span>
              <span className="flex items-center gap-1 text-caption-md text-text-secondary">
                <span className="material-symbols-outlined text-base">play_arrow</span>
                {formatCount(interactionStats.viewCount)} views
              </span>
              <span className="text-caption-md text-text-secondary">{formatDuration(video.durationSeconds)}</span>
            </div>
            {video.description && (
              <p className="mt-3 text-body-sm text-text-primary/95">{video.description}</p>
            )}
            {video.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {video.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 text-caption-xs font-medium text-primary bg-primary-muted rounded-full"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Interaction Rail (agent B component; stub until merged) */}
        <InteractionRail
          videoId={video.id}
          stats={interactionStats}
          onOpenComments={() => setCommentsOpen((prev) => !prev)}
          onShareResolved={handleShareResolved}
        />
      </div>

      {/* Comments Drawer (agent B component; stub until merged) */}
      <CommentsDrawer
        videoId={video.id}
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        commentCount={interactionStats.commentCount}
      />

      {/* Fallback share sheet (native share is attempted by `handleShareResolved`) */}
      {shareUrl && <ShareMenu url={shareUrl} onClose={() => setShareUrl(null)} />}
    </div>
  );
}

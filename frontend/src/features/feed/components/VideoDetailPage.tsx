import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { videoApi, type VideoStatsResponse } from '../api/videos';
import { ShareMenu } from './ShareMenu';
import { MuteToggle, SeekBar } from './PlaybackControls';
import { absoluteShareUrl, countShare, shareExternally } from '../share';
import { VideoPlayer, type VideoPlayerHandle } from '../../../core/hls/VideoPlayer';
import { useVideoOrientation } from '../hooks/useVideoOrientation';
import { useTranslation } from '../../../core/i18n';
import { Icon } from '../../../core/ui';
import type { Video } from '../../../core/types';
import { useTelemetry } from '../../../core/telemetry/useTelemetry';
import { InteractionRail } from '../../interactions/components/InteractionRail';
import { CommentsDrawer } from '../../comments/components/CommentsDrawer';
import { FollowButton } from '../../../core/ui/FollowButton';
import { logger } from '../../../core/logger';
import { formatDuration, formatTimeAgo, formatCount } from '../../../core/utils/format';

/**
 * Single video view for the deep link `/video/:id`.
 *
 * Loads the video via `GET /api/videos/{id}` and renders player, seekable
 * progress bar, mute toggle, metadata, interaction rail, comments drawer and
 * the fallback share sheet.
 */
export function VideoDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { trackView } = useTelemetry();
  const { t } = useTranslation();

  const [video, setVideo] = useState<Video | null>(null);
  const [stats, setStats] = useState<VideoStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareDialogUrl, setShareDialogUrl] = useState<string | null>(null);
  const playerRef = useRef<VideoPlayerHandle>(null);
  const currentIdRef = useRef<string | undefined>(id);
  const { orientation, reportSize } = useVideoOrientation({
    thumbnailUrl: video?.thumbnailUrl ?? null,
  });
  const portrait = orientation === 'portrait';

  // `load` is an effect dependency; reading `t` through a ref keeps the
  // callback identity stable so a language switch does not reload the video
  // (and does not double-count the view).
  const translateRef = useRef(t);
  useEffect(() => {
    translateRef.current = t;
  }, [t]);

  // Keep the current route id available to async share callbacks.
  useEffect(() => {
    currentIdRef.current = id;
  }, [id]);

  const load = useCallback(async () => {
    if (!id) {
      setError(translateRef.current('video.error.missing_id'));
      setLoading(false);
      return;
    }

    setShareDialogUrl(null);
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
      setError(
        reason instanceof Error ? reason.message : translateRef.current('video.error.load'),
      );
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

  /** Refreshes the share counter after a completed share action. */
  const handleShared = useCallback((sharedVideoId: string, shareCount: number | null) => {
    if (currentIdRef.current !== sharedVideoId) return;
    if (shareCount !== null) {
      setStats((prev) => (prev ? { ...prev, shareCount } : prev));
      return;
    }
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
  }, []);

  // Native sheet first; fallback dialog only when native sharing is
  // unavailable. The counter is persisted after a completed action only.
  const handleShareRequest = useCallback(
    (urlFromRail: string) => {
      if (!video) return;
      const sharedVideoId = video.id;
      const url = absoluteShareUrl(urlFromRail || video.shareUrl);
      void shareExternally({
        url,
        title: video.title,
        countShare: async () => {
          const count = await countShare(sharedVideoId);
          handleShared(sharedVideoId, count);
        },
        openFallback: () => {
          if (currentIdRef.current === sharedVideoId) {
            setShareDialogUrl(url);
          }
        },
      });
    },
    [handleShared, video],
  );

  const handleSeek = useCallback((timeSeconds: number) => {
    playerRef.current?.seek(timeSeconds);
    setCurrentTime(timeSeconds);
  }, []);

  const handleLoadedMetadata = useCallback(
    (seconds: number) => {
      setDuration(seconds);
      const element = playerRef.current?.getElement();
      if (element) {
        reportSize(element.videoWidth, element.videoHeight);
      }
    },
    [reportSize],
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
      savesCount: video?.savesCount ?? 0,
      myReaction: null,
    };
  }, [stats, video]);

  if (loading) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 items-center justify-center text-text-secondary">
          <p>{t('video.loading')}</p>
        </div>
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
        <div className="flex min-h-75 flex-col items-center justify-center gap-4 text-text-secondary">
          <p>{error ?? t('video.error.not_found')}</p>
          <Link
            to="/for-you"
            className="px-4 py-2 border border-primary text-primary rounded-lg hover:bg-primary-muted transition-colors"
          >
            {t('video.back')}
          </Link>
        </div>
      </div>
    );
  }

  const totalDuration = duration > 0 ? duration : video.durationSeconds;

  return (
    <div className="relative w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <div className="mb-4">
        <Link
          to="/for-you"
          className="inline-flex items-center gap-1 text-body-sm text-text-secondary hover:text-text-primary transition-colors"
        >
          <Icon name="arrow_back" className="text-icon-sm" />
          {t('video.back')}
        </Link>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Player — framed to the video's real orientation instead of a
            forced 16:9 box, and height-capped so portrait clips do not fill
            the whole viewport. */}
        <div className="relative min-w-0 flex-1">
          <div
            className={`group relative overflow-hidden rounded-lg border border-hairline bg-video-bg ${
              portrait
                ? 'video-detail__frame video-detail__frame--portrait'
                : 'video-detail__frame video-detail__frame--landscape'
            }`}
          >
            <VideoPlayer
              className="h-full w-full"
              fit="contain"
              muted={muted}
              paused={paused}
              ref={playerRef}
              status={video.status}
              video={video}
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={setCurrentTime}
              showLoading={true}
            />
            <button
              aria-label={paused ? t('player.a11y.play') : t('player.a11y.pause')}
              className={`absolute inset-0 flex items-center justify-center text-text-primary/80 transition-opacity pointer-events-auto ${
                paused ? 'opacity-80' : 'opacity-0 hover:opacity-80'
              }`}
              onClick={() => setPaused((value) => !value)}
              type="button"
            >
              <Icon name={paused ? 'play_arrow' : 'pause'} className="text-icon-2xl" />
            </button>
          </div>

          {/* Playback controls */}
          <div className="mt-2 flex items-center gap-2">
            <SeekBar
              className="flex-1"
              currentTime={currentTime}
              duration={totalDuration}
              onSeek={handleSeek}
            />
            <span className="text-caption-sm text-text-secondary tabular-nums">
              {formatDuration(Math.floor(currentTime))} / {formatDuration(Math.floor(totalDuration))}
            </span>
            <MuteToggle muted={muted} onToggle={() => setMuted((value) => !value)} />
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
                <Icon name="play_arrow" className="text-icon-sm" />
                {t('video.views', { count: formatCount(interactionStats.viewCount) })}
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
                    className="px-2 py-0.5 text-caption-xs font-medium text-primary bg-primary-muted rounded-lg"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Interaction Rail — a sidebar on desktop, a compact action bar on
            phones (see `.video-detail__rail` in index.css). */}
        <div className="video-detail__rail">
          <InteractionRail
            author={video.author}
            shareUrl={video.shareUrl}
            stats={interactionStats}
            videoId={video.id}
            onOpenComments={() => setCommentsOpen((prev) => !prev)}
            onShareResolved={handleShareRequest}
          />
        </div>
      </div>

      {/* Comments Drawer */}
      <CommentsDrawer
        videoId={video.id}
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        commentCount={interactionStats.commentCount}
      />

      {/* Fallback share sheet (native share is attempted first) */}
      {shareDialogUrl && (
        <ShareMenu
          url={shareDialogUrl}
          title={video.title}
          videoId={video.id}
          onClose={() => setShareDialogUrl(null)}
          onShared={(count) => handleShared(video.id, count)}
        />
      )}
    </div>
  );
}

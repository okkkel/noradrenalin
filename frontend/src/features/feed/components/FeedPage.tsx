import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FeedProvider } from '../state/FeedContext';
import { useFeed } from '../hooks/useFeed';
import type { FeedMode } from '../api/feed';
import { videoApi } from '../api/videos';
import { ShareMenu } from './ShareMenu';
import { MuteToggle, SeekBar } from './PlaybackControls';
import { absoluteShareUrl, countShare, shareExternally } from '../share';
import { VideoPlayer, type VideoPlayerHandle } from '../../../core/hls/VideoPlayer';
import { useTranslation } from '../../../core/i18n';
import { Icon } from '../../../core/ui';
import { useTelemetry } from '../../../core/telemetry/useTelemetry';
import { useVideoPlayer } from '../../../core/utils/hooks/useVideoPlayer';
import { InteractionRail, type InteractionStats } from '../../interactions/components/InteractionRail';
import { CommentsDrawer } from '../../comments/components/CommentsDrawer';
import { FollowButton } from '../../friends/components/FollowButton';
import { logger } from '../../../core/logger';
import { formatDuration } from '../../../core/utils/format';

/**
 * Route entry for `/for-you` and `/following`.
 *
 * The feed provider is keyed by mode so switching tabs remounts the feed with
 * a fresh cursor/state, and the ranking mode is passed down to the API.
 */
export function FeedPage() {
  const location = useLocation();
  const mode: FeedMode = location.pathname === '/following' ? 'following' : 'foryou';

  return (
    <FeedProvider key={mode}>
      <FeedScreen mode={mode} />
    </FeedProvider>
  );
}

/** Skeleton shown while the first feed page loads (no full-screen spinner). */
function FeedSkeleton() {
  return (
    <div className="flex min-h-page items-center justify-center p-6">
      <div className="w-full max-w-video animate-pulse space-y-3">
        <div className="aspect-video rounded-lg border border-hairline bg-surface-raised" />
        <div className="h-3 w-2/3 rounded-full bg-surface-raised" />
        <div className="h-3 w-1/3 rounded-full bg-surface-raised" />
      </div>
    </div>
  );
}

/** Vertical feed screen: player, interaction rail and comments drawer. */
function FeedScreen({ mode }: { mode: FeedMode }) {
  const { t } = useTranslation();
  const {
    videos,
    currentIndex,
    isLoading,
    isFetchingMore,
    error,
    goToNext,
    goToPrevious,
    refresh,
  } = useFeed(mode);

  const {
    paused,
    currentTime,
    duration,
    setPaused,
    setCurrentTime,
    setDuration,
    setLoading: setVideoLoading,
    setError: setVideoError,
    reset: resetVideoPlayer,
  } = useVideoPlayer();

  const { trackView } = useTelemetry();

  const [stats, setStats] = useState<InteractionStats | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [muted, setMuted] = useState(true);
  const [shareDialogUrl, setShareDialogUrl] = useState<string | null>(null);
  const playerRef = useRef<VideoPlayerHandle>(null);
  const currentVideoIdRef = useRef<string | null>(null);

  const video = videos[currentIndex];
  const videoId = video?.id ?? null;

  // Reset player and per-video state when the current video changes.
  // Deferred to a microtask so the synchronous resets do not run directly
  // inside the effect body.
  useEffect(() => {
    currentVideoIdRef.current = videoId;
    if (!videoId) {
      return;
    }
    void Promise.resolve().then(() => {
      resetVideoPlayer();
      setVideoLoading(true);
      setVideoError(false);
      setCommentsOpen(false);
      setShareDialogUrl(null);
      setStats(null);
      trackView(videoId);
    });
  }, [videoId, resetVideoPlayer, setVideoLoading, setVideoError, trackView]);

  // Interaction stats come from the interactions endpoint; until it answers
  // the rail falls back to the counters of the feed response.
  useEffect(() => {
    if (!videoId) {
      return;
    }
    let cancelled = false;
    void videoApi
      .getStats(videoId)
      .then((fresh) => {
        if (!cancelled) setStats(fresh);
      })
      .catch((reason) => {
        if (!cancelled) {
          logger.warn('[Swipe] FeedPage', 'Video stats unavailable, using feed counters', reason);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [videoId]);

  /** Refreshes the share counter after a completed share action. */
  const handleShared = useCallback((sharedVideoId: string, shareCount: number | null) => {
    if (currentVideoIdRef.current !== sharedVideoId) return;
    if (shareCount !== null) {
      setStats((prev) => (prev ? { ...prev, shareCount } : prev));
      return;
    }
    void videoApi
      .getStats(sharedVideoId)
      .then((fresh) => {
        if (currentVideoIdRef.current === sharedVideoId) {
          setStats(fresh);
        }
      })
      .catch((reason) => {
        logger.warn('[Swipe] FeedPage', 'Failed to refresh stats after share', reason);
      });
  }, []);

  // Rail share click: native sheet first, fallback dialog only when native
  // sharing is unavailable. The counter is persisted after a completed action
  // only (never on click/open/cancel).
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
          if (currentVideoIdRef.current === sharedVideoId) {
            setShareDialogUrl(url);
          }
        },
      });
    },
    [handleShared, video],
  );

  // Keyboard navigation: up/down moves through the feed, space toggles
  // playback. Text inputs (comments, share dialog) keep their own keys.
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowDown') goToNext();
      if (event.key === 'ArrowUp') goToPrevious();
      if (event.key === ' ') {
        event.preventDefault();
        setPaused((value) => !value);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [goToNext, goToPrevious, setPaused]);

  const handleSeek = useCallback(
    (timeSeconds: number) => {
      playerRef.current?.seek(timeSeconds);
      setCurrentTime(timeSeconds);
    },
    [setCurrentTime],
  );

  const interactionStats = useMemo<InteractionStats>(() => {
    if (stats) {
      return stats;
    }
    return {
      likeCount: video?.likesCount ?? 0,
      dislikeCount: 0,
      shareCount: video?.shareCount ?? 0,
      commentCount: video?.commentCount ?? 0,
      myReaction: null,
    };
  }, [stats, video]);

  if (error) {
    return (
      <div className="flex min-h-page items-center justify-center gap-4 p-6 text-text-secondary">
        <p>{error}</p>
        <button
          onClick={() => void refresh()}
          type="button"
          className="px-4 py-2 border border-primary text-primary rounded-lg hover:bg-primary-muted transition-colors"
        >
          {t('feed.retry')}
        </button>
      </div>
    );
  }

  if (!video) {
    if (isLoading) {
      return <FeedSkeleton />;
    }
    const message =
      mode === 'following' ? t('feed.empty.following') : t('feed.empty.ready');
    return (
      <div className="flex min-h-page items-center justify-center gap-4 p-6 text-text-secondary">
        <p>{message}</p>
      </div>
    );
  }

  const totalDuration = duration > 0 ? duration : video.durationSeconds;

  return (
    <div className="relative flex h-page flex-col bg-surface overflow-hidden">
      {/* Main Feed Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 flex min-w-0 items-center justify-center p-4 overflow-hidden">
          <div className="relative flex h-full w-full max-w-video items-end gap-3">
            {/* Video Player Container */}
            <div className="group relative flex-1 aspect-video flex-shrink-0 overflow-hidden rounded-lg border border-hairline bg-video-bg">
              <VideoPlayer
                className="w-full h-full"
                muted={muted}
                paused={paused}
                ref={playerRef}
                status={video.status}
                video={video}
                onTimeUpdate={setCurrentTime}
                onLoadedMetadata={setDuration}
                showLoading={true}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-gradient-video-end via-transparent to-transparent pointer-events-none" />

              {/* Bottom Overlay - Creator Info, Caption, Progress */}
              <div className="absolute bottom-0 left-0 right-0 p-4 pointer-events-none bg-gradient-to-b from-gradient-video-start to-gradient-video-end">
                <div className="flex items-center gap-2 mb-2 pointer-events-auto">
                  <Link
                    to={`/profile/${video.author.id}`}
                    className="text-body-md font-semibold text-text-primary truncate hover:underline"
                  >
                    @{video.author.username ?? video.author.displayName}
                  </Link>
                  <FollowButton
                    userId={video.author.id}
                    initialIsFollowing={video.author.isFollowing ?? false}
                    size="sm"
                  />
                </div>
                <p className="text-body-sm text-text-primary/95 mb-3">{video.description ?? video.title}</p>
                <div className="flex items-center gap-2 pointer-events-auto">
                  <SeekBar
                    className="flex-1"
                    currentTime={currentTime}
                    duration={totalDuration}
                    onSeek={handleSeek}
                  />
                  <span className="w-20 text-right text-caption-sm text-text-secondary tabular-nums">
                    {formatDuration(Math.floor(currentTime))} / {formatDuration(Math.floor(totalDuration))}
                  </span>
                  <MuteToggle
                    className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                    muted={muted}
                    onToggle={() => setMuted((value) => !value)}
                  />
                </div>
              </div>

              {/* Play/Pause Toggle */}
              <button
                aria-label={paused ? t('player.a11y.play') : t('player.a11y.pause')}
                className="absolute inset-0 flex items-center justify-center text-text-primary/80 opacity-0 hover:opacity-80 transition-opacity pointer-events-auto"
                onClick={() => setPaused((value) => !value)}
                type="button"
              >
                <Icon name={paused ? 'play_arrow' : 'pause'} className="text-icon-2xl" />
              </button>
            </div>

            {/* Interaction Rail */}
            <InteractionRail
              author={video.author}
              shareUrl={video.shareUrl}
              stats={interactionStats}
              videoId={video.id}
              onOpenComments={() => setCommentsOpen((prev) => !prev)}
              onShareResolved={handleShareRequest}
            />
          </div>
        </main>

        {/* Comments Drawer */}
        <CommentsDrawer
          videoId={video.id}
          open={commentsOpen}
          onClose={() => setCommentsOpen(false)}
          commentCount={interactionStats.commentCount}
        />
      </div>

      {/* Feed Counter */}
      <div className="absolute bottom-20 left-4 text-caption-xs text-text-secondary pointer-events-none">
        {currentIndex + 1} / {videos.length} · {formatDuration(video.durationSeconds)}
        {isFetchingMore && ` · ${t('feed.loading_more')}`}
      </div>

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

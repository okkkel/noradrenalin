import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FeedProvider } from '../state/FeedContext';
import { useFeed } from '../hooks/useFeed';
import type { FeedMode } from '../api/feed';
import { videoApi } from '../api/videos';
import { ShareMenu, tryNativeShare } from './ShareMenu';
import { VideoPlayer } from '../../../core/hls/VideoPlayer';
import { useTelemetry } from '../../../core/telemetry/useTelemetry';
import { useVideoPlayer } from '../../../core/utils/hooks/useVideoPlayer';
import { useNavigation } from '../../../core/navigation/NavigationContext';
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

/** Vertical feed screen: tabs, player, interaction rail and comments drawer. */
function FeedScreen({ mode }: { mode: FeedMode }) {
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
    progressPercent,
    setPaused,
    setCurrentTime,
    setDuration,
    setLoading: setVideoLoading,
    setError: setVideoError,
    reset: resetVideoPlayer,
  } = useVideoPlayer();

  const { trackView } = useTelemetry();
  const { navigateToFeed } = useNavigation();

  const [stats, setStats] = useState<InteractionStats | null>(null);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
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
      setStats(null);
      setShareUrl(null);
      trackView(videoId);
    });
  }, [videoId, resetVideoPlayer, setVideoLoading, setVideoError, trackView]);

  // Interaction stats come from agent B's endpoint; until it is merged the
  // call fails and the rail falls back to the counters of the feed response.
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

  // Keyboard navigation: up/down moves through the feed, space toggles playback.
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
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

  const handleTabClick = useCallback(
    (target: FeedMode) => (event: MouseEvent<HTMLAnchorElement>) => {
      // Let modified clicks (new tab, etc.) behave natively.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      navigateToFeed(target);
    },
    [navigateToFeed]
  );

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
          if (currentVideoIdRef.current === sharedVideoId) {
            setStats(fresh);
          }
        })
        .catch((reason) => {
          logger.warn('[Swipe] FeedPage', 'Failed to refresh stats after share', reason);
        });

      // Native share first; the fallback sheet opens only when it fails.
      void tryNativeShare(url, video.title).then((handled) => {
        if (!handled && currentVideoIdRef.current === sharedVideoId) {
          setShareUrl(url);
        }
      });
    },
    [video]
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
          className="px-4 py-2 border border-primary text-primary rounded-xl hover:bg-primary-muted transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!video) {
    const message = isLoading
      ? 'Loading feed…'
      : mode === 'following'
        ? 'No videos from people you follow yet.'
        : 'No ready videos yet.';
    return (
      <div className="flex min-h-page items-center justify-center gap-4 p-6 text-text-secondary">
        <p>{message}</p>
      </div>
    );
  }

  const tabClass = (active: boolean) =>
    `relative py-1 text-body-md transition-colors ${
      active ? 'font-semibold text-primary' : 'font-medium text-text-secondary hover:text-text-primary'
    }`;

  return (
    <div className="relative flex h-page flex-col bg-surface overflow-hidden">
      {/* Header with router-driven Tabs */}
      <header className="flex h-14 shrink-0 items-center justify-center border-b border-border-subtle bg-surface/80 backdrop-blur-lg">
        <div className="flex items-center gap-6 px-4" role="tablist" aria-label="Feed tabs">
          <Link
            to="/following"
            role="tab"
            aria-selected={mode === 'following'}
            onClick={handleTabClick('following')}
            className={tabClass(mode === 'following')}
          >
            Following
            {mode === 'following' && (
              <span className="absolute -bottom-1 left-0 right-0 h-0.5 bg-primary rounded-full" />
            )}
          </Link>
          <Link
            to="/for-you"
            role="tab"
            aria-selected={mode === 'foryou'}
            onClick={handleTabClick('foryou')}
            className={tabClass(mode === 'foryou')}
          >
            For You
            {mode === 'foryou' && (
              <span className="absolute -bottom-1 left-0 right-0 h-0.5 bg-primary rounded-full" />
            )}
          </Link>
        </div>
      </header>

      {/* Main Feed Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 flex min-w-0 items-center justify-center p-4 overflow-hidden">
          <div className="relative flex h-full w-full max-w-video items-end gap-3">
            {/* Video Player Container */}
            <div className="relative flex-1 aspect-video flex-shrink-0 overflow-hidden rounded-xl border border-border-subtle bg-video-bg">
              <VideoPlayer
                className="w-full h-full"
                paused={paused}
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
                  <div className="flex-1 h-0.75 rounded-full bg-border-strong">
                    <div id="scrub-bar" className="h-full rounded-full bg-primary transition-[width] duration-100 ease-linear" style={{ width: `${progressPercent}%` }} />
                  </div>
                  <span className="text-caption-sm text-text-secondary tabular-nums w-12 text-right">{formatDuration(Math.floor(currentTime))}</span>
                </div>
              </div>

              {/* Play/Pause Toggle */}
              <button
                aria-label={paused ? 'Play video' : 'Pause video'}
                className="absolute inset-0 flex items-center justify-center text-text-primary/80 opacity-0 hover:opacity-80 transition-opacity pointer-events-auto"
                onClick={() => setPaused((value) => !value)}
                type="button"
              >
                <span className="material-symbols-outlined text-3xl">{paused ? 'play_arrow' : 'pause'}</span>
              </button>
            </div>

            {/* Interaction Rail (agent B component; stub until merged) */}
            <InteractionRail
              videoId={video.id}
              stats={interactionStats}
              onOpenComments={() => setCommentsOpen((prev) => !prev)}
              onShareResolved={handleShareResolved}
            />
          </div>
        </main>

        {/* Comments Drawer (agent B component; stub until merged) */}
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
        {isFetchingMore && ' · loading more…'}
      </div>

      {/* Fallback share sheet (native share is attempted by `handleShareResolved`) */}
      {shareUrl && <ShareMenu url={shareUrl} onClose={() => setShareUrl(null)} />}
    </div>
  );
}

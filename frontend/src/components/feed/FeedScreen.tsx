import { useState, useEffect, useCallback } from 'react';
import { useFeed } from '../../features/feed/hooks/useFeed';
import { useCurrentVideo } from '../../features/feed/hooks/useCurrentVideo';
import { useTelemetry } from '../../core/telemetry/useTelemetry';
import { TopBar, BottomNav, type FeedTab } from '../layout';
import { PauseIndicator } from '../../features/feed/components/PauseIndicator';
import { CreatorMetaPanel } from '../../features/feed/components/CreatorMetaPanel';
import { ActionsSidebar } from '../../features/feed/components/ActionsSidebar';
import { VideoPlayer } from '../../core/hls/VideoPlayer';
import { useAuth } from '../../core/auth/context/AuthContext';

/**
 * Full-screen feed with a mock video, creator panel, and bottom navigation.
 */
export function FeedScreen() {
  const { logout } = useAuth();
  const { videos, currentIndex, isLoading, error, goToNext, goToPrevious, refresh } = useFeed();
  const currentVideo = useCurrentVideo();
  const telemetry = useTelemetry();

  const [isPaused, setIsPaused] = useState(false);
  const [activeTab, setActiveTab] = useState<FeedTab>('foryou');
  const [likedVideos, setLikedVideos] = useState<Record<string, boolean>>({});
  const [followedVideoId, setFollowedVideoId] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        goToNext();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        goToPrevious();
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPaused((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [goToNext, goToPrevious]);

  const currentVideoId = currentVideo?.id;

  useEffect(() => {
    if (currentVideoId) {
      telemetry.trackView(currentVideoId);
    }
  }, [currentVideoId, telemetry]);

  const handleLike = useCallback(() => {
    if (!currentVideo) return;
    setLikedVideos((prev) => ({ ...prev, [currentVideo.id]: !prev[currentVideo.id] }));
    telemetry.trackLike(currentVideo.id);
  }, [currentVideo, telemetry]);

  const togglePause = useCallback(() => {
    setIsPaused((prev) => !prev);
  }, []);

  const hashtags = currentVideo?.description
    ? currentVideo.description.match(/#[a-zA-Z0-9_äöüÄÖÜ]+/g) || ['#berlin', '#streetstyle', '#swipe']
    : ['#swipe', '#video'];

  if (!isLoading && videos.length === 0) {
    return (
      <main className="relative flex min-h-device w-full max-w-device mx-auto flex-col items-center justify-center p-6 bg-surface rounded-2xl border border-border-subtle">
        <div className="w-16 h-16 bg-surface-high rounded-2xl flex items-center justify-center mb-4">
          <svg className="w-8 h-8 stroke-primary stroke-2 fill-none" viewBox="0 0 24 24">
            <polygon points="23 7 16 12 23 17 23 7" />
            <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
          </svg>
        </div>
        <h2 className="text-heading-md font-bold mb-2 text-text-primary">No videos loaded</h2>
        <p className="text-caption-sm text-text-secondary text-center mb-6">
          The video feed is currently empty or has not been initialized yet.
        </p>
        <button
          type="button"
          onClick={() => void refresh()}
          className="px-5 py-2.5 text-caption-md font-bold text-text-inverse bg-primary rounded-xl uppercase tracking-wider active:scale-98 transition-transform"
        >
          Reload
        </button>
      </main>
    );
  }

  const isLiked = Boolean(currentVideo && likedVideos[currentVideo.id]);
  const isFollowing = currentVideo?.id === followedVideoId;

  return (
    <main
      className="relative flex min-h-device w-full max-w-device mx-auto flex-col justify-between overflow-hidden bg-surface"
      data-purpose="mobile-viewport"
    >
      <div
        className="absolute inset-0 z-0 cursor-pointer"
        onClick={togglePause}
        data-purpose="background-media-layer"
      >
        {currentVideo ? (
          <VideoPlayer
            video={currentVideo}
            paused={isPaused}
            className="w-full h-full object-cover object-center"
            onTimeUpdate={(time, dur) => {
              setCurrentTime(time);
              setDuration(dur);
            }}
          />
        ) : (
          <div className="w-full h-full bg-surface-high flex items-center justify-center text-text-secondary/40 text-caption-sm">
            Placeholder video (loading...)
          </div>
        )}
        <div className="absolute inset-0 bg-black/20" />
      </div>

      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        leftSlot={videos.length > 0 ? `${currentIndex + 1}/${videos.length}` : undefined}
        onLogout={logout}
      />

      <PauseIndicator visible={isPaused} onToggle={togglePause} />

      <div className="relative z-20 flex-1 flex items-end justify-between px-3 pb-3 pointer-events-none">
        <div className="pointer-events-auto">
          <CreatorMetaPanel
            video={currentVideo}
            isFollowing={isFollowing}
            onToggleFollow={() =>
              setFollowedVideoId((previous) => (previous === currentVideo?.id ? null : currentVideo?.id ?? null))
            }
            hashtags={hashtags}
          />
        </div>
        <div className="pointer-events-auto">
          <ActionsSidebar
            video={currentVideo}
            isLiked={isLiked}
            isSaved={false}
            onLike={handleLike}
            onSave={() => {}}
            onComment={() => {}}
            onShare={() => {}}
            commentsCount={0}
            commentsOpen={false}
          />
        </div>
      </div>

      <div className="relative z-20 w-full flex flex-col bg-surface" data-purpose="bottom-controls-wrapper">
        <div className="w-full h-0.5 bg-border-subtle" data-purpose="video-progressbar">
          <div
            className="h-full bg-primary transition-all duration-100 ease-out"
            style={{ width: duration > 0 ? `${(currentTime / duration) * 100}%` : '0%' }}
          />
        </div>

        <BottomNav activeTab="forYou" />

        <div className="w-full flex justify-center pb-1.5 bg-surface" data-purpose="home-indicator">
          <div className="w-32 h-1 bg-text-primary/40 rounded-full" />
        </div>
      </div>

      {error && (
        <div className="absolute top-16 left-4 right-4 bg-error/90 text-text-inverse text-caption-sm p-2 rounded-xl z-50 text-center font-medium">
          {error}
        </div>
      )}
    </main>
  );
}
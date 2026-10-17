import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import type { Video } from '../../../core/types';
import { VideoPlayer, type VideoPlayerHandle } from '../../../core/hls/VideoPlayer';
import { useTranslation } from '../../../core/i18n';
import { Icon } from '../../../core/ui';
import { logger } from '../../../core/logger';
import { formatDuration } from '../../../core/utils/format';
import { useVideoPlayer } from '../../../core/utils/hooks/useVideoPlayer';
import { useVideoFrameInsets } from '../hooks/useVideoFrameInsets';
import { useVideoOrientation } from '../hooks/useVideoOrientation';
import {
  InteractionRail,
  type InteractionStats,
} from '../../interactions/components/InteractionRail';
import { FollowButton } from '../../friends/components/FollowButton';
import { videoApi } from '../api/videos';
import { absoluteShareUrl, countShare, shareExternally } from '../share';
import { ShareMenu } from './ShareMenu';
import { MuteToggle, SeekBar } from './PlaybackControls';

export interface FeedVideoItemProps {
  /** Video rendered by this item. */
  video: Video;
  /** Position in the loaded feed (for keyboard toggles + a11y). */
  index: number;
  /** True while this item is the snapped/current one. */
  isCurrent: boolean;
  /**
   * True while this item is engaged (hovered on fine pointers, snapped on
   * touch devices, pinned after an explicit play). Only then may it stream.
   */
  active: boolean;
  /** Playback preference: start automatically when engaged. */
  autoplay: boolean;
  /** True once the real playback preferences have been fetched. */
  settingsLoaded: boolean;
  /** Playback preference: repeat when the video ends. */
  loop: boolean;
  /** Global mute state shared by all items. */
  muted: boolean;
  /** Toggles the global mute state. */
  onToggleMute(): void;
  /** Opens the shared comments drawer for this video. */
  onOpenComments(videoId: string, commentCount: number): void;
  /** Reports an explicit play/pause of this item (pins/unpins the stream). */
  onPlaybackIntent(index: number, paused: boolean): void;
  /** Registers/unregisters the playback toggle for keyboard shortcuts. */
  registerToggle(index: number, toggle: (() => void) | null): void;
}

/**
 * One full-viewport item of the snap feed: player stage, overlays and rail.
 *
 * The item stays mounted while the user scrolls, but its media source is only
 * attached while `active` *and* playback is wanted — everything else shows the
 * poster only (see `VideoPlayer`). Comments/share/stats are item-local so a
 * scrolled-away item can not clobber the visible one.
 */
export function FeedVideoItem({
  video,
  index,
  isCurrent,
  active,
  autoplay,
  settingsLoaded,
  loop,
  muted,
  onToggleMute,
  onOpenComments,
  onPlaybackIntent,
  registerToggle,
}: FeedVideoItemProps) {
  const { t } = useTranslation();
  const playerRef = useRef<VideoPlayerHandle>(null);
  const playerBoxRef = useRef<HTMLDivElement>(null);
  const [stats, setStats] = useState<InteractionStats | null>(null);
  const [shareDialogUrl, setShareDialogUrl] = useState<string | null>(null);
  const statsRequestedRef = useRef(false);
  /** True once the user started this item explicitly (click/space). */
  const userStartedRef = useRef(false);

  const {
    paused,
    currentTime,
    duration,
    setPaused,
    setCurrentTime,
    setDuration,
  } = useVideoPlayer(true);
  const { orientation, reportSize, frameAspectRatio } = useVideoOrientation(video);
  const wide = orientation === 'landscape';
  const frameInsets = useVideoFrameInsets({
    enabled: wide,
    frameAspectRatio,
    boxRef: playerBoxRef,
  });
  /**
   * Wide stages center the `contain`-fitted frame between letterbox bars: the
   * custom properties push the rail (and the overlay's reserved strip) past
   * the bars onto the frame's actual edge. Portrait stages use the static
   * insets of `.feed-rail`/`.feed-overlay`.
   */
  const railFrameVars =
    wide && frameInsets && (frameInsets.x > 0 || frameInsets.y > 0)
      ? ({
          '--feed-rail-inset-x': `${frameInsets.x}px`,
          '--feed-rail-inset-y': `${frameInsets.y}px`,
        } as CSSProperties)
      : undefined;

  // Autoplay: start as soon as the item becomes engaged — but wait for the
  // real preference and never override an explicit user start.
  useEffect(() => {
    if (!settingsLoaded) return;
    if (active && autoplay) {
      setPaused(false);
      return;
    }
    if (!autoplay && !userStartedRef.current) {
      setPaused(true);
    }
  }, [settingsLoaded, active, autoplay, setPaused]);

  // Stats are fetched lazily for the visible item only — one request per
  // item, never a burst for every loaded video.
  useEffect(() => {
    if (!isCurrent || statsRequestedRef.current) return;
    statsRequestedRef.current = true;
    let cancelled = false;
    void videoApi
      .getStats(video.id)
      .then((fresh) => {
        if (!cancelled) setStats(fresh);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          logger.warn('[Swipe] FeedVideoItem', 'Video stats unavailable, using feed counters', reason);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isCurrent, video.id]);

  // The media element pauses itself on `ended` (loop off) or when autoplay is
  // blocked; mirror that in the UI so the play button shows up.
  const handleElementPlay = useCallback(() => setPaused(false), [setPaused]);
  const handleElementPause = useCallback(() => setPaused(true), [setPaused]);

  // Metadata also feeds the orientation fallback for videos whose thumbnail
  // probe could not measure (e.g. no thumbnail at all).
  const handleLoadedMetadata = useCallback(
    (seconds: number) => {
      setDuration(seconds);
      const element = playerRef.current?.getElement();
      if (element) {
        reportSize(element.videoWidth, element.videoHeight);
      }
    },
    [setDuration, reportSize],
  );

  const togglePlayback = useCallback(() => {
    const next = !paused;
    if (!next) {
      userStartedRef.current = true;
    }
    setPaused(next);
    onPlaybackIntent(index, next);
  }, [paused, setPaused, index, onPlaybackIntent]);

  // Keyboard (space) toggles the snapped item through this registry.
  useEffect(() => {
    registerToggle(index, togglePlayback);
    return () => registerToggle(index, null);
  }, [registerToggle, index, togglePlayback]);

  const handleSeek = useCallback(
    (timeSeconds: number) => {
      playerRef.current?.seek(timeSeconds);
      setCurrentTime(timeSeconds);
    },
    [setCurrentTime],
  );

  /** Refreshes the share counter after a completed share action. */
  const handleShared = useCallback(
    (shareCount: number | null) => {
      if (shareCount !== null) {
        setStats((prev) => (prev ? { ...prev, shareCount } : prev));
        return;
      }
      void videoApi
        .getStats(video.id)
        .then(setStats)
        .catch((reason: unknown) => {
          logger.warn('[Swipe] FeedVideoItem', 'Failed to refresh stats after share', reason);
        });
    },
    [video.id],
  );

  // Rail share click: native sheet first, fallback dialog only when native
  // sharing is unavailable. The counter is persisted after a completed action
  // only (never on click/open/cancel).
  const handleShareRequest = useCallback(
    (urlFromRail: string) => {
      const sharedVideoId = video.id;
      const url = absoluteShareUrl(urlFromRail || video.shareUrl);
      void shareExternally({
        url,
        title: video.title,
        countShare: async () => {
          handleShared(await countShare(sharedVideoId));
        },
        openFallback: () => setShareDialogUrl(url),
      });
    },
    [handleShared, video.id, video.shareUrl, video.title],
  );

  const interactionStats = useMemo<InteractionStats>(() => {
    if (stats) {
      return stats;
    }
    return {
      likeCount: video.likesCount ?? 0,
      dislikeCount: 0,
      shareCount: video.shareCount ?? 0,
      commentCount: video.commentCount ?? 0,
      savesCount: video.savesCount ?? 0,
      myReaction: null,
    };
  }, [stats, video]);

  const totalDuration = duration > 0 ? duration : video.durationSeconds;
  const playLabel = paused ? t('player.a11y.play') : t('player.a11y.pause');

  return (
    <article
      aria-label={video.title}
      aria-posinset={index + 1}
      aria-setsize={-1}
      className="feed-item"
      data-video-id={video.id}
    >
      <div className={wide ? 'feed-stage feed-stage--wide' : 'feed-stage'}>
        {/* Landscape only: blurred poster plane behind the letterbox bars. */}
        {wide && video.thumbnailUrl && (
          <img
            alt=""
            aria-hidden="true"
            className="feed-backdrop"
            decoding="async"
            src={video.thumbnailUrl}
          />
        )}
        <div
          className={wide ? 'feed-player feed-player--wide group' : 'feed-player group'}
          ref={playerBoxRef}
          style={railFrameVars}
        >
          <VideoPlayer
            active={active}
            className="absolute inset-0"
            fit="contain"
            loop={loop}
            muted={muted}
            paused={paused}
            ref={playerRef}
            showLoading={active}
            status={video.status}
            video={video}
            onLoadedMetadata={handleLoadedMetadata}
            onPause={handleElementPause}
            onPlay={handleElementPlay}
            onTimeUpdate={setCurrentTime}
          />

          {/* Letterbox tint + bottom scrim */}
          <div className="pointer-events-none absolute inset-0 z-0 bg-gradient-to-t from-gradient-video-end via-transparent to-transparent" />

          {/* Quiet hint that this item plays in the wide/landscape layout. */}
          {wide && (
            <span aria-hidden="true" className="feed-landscape-hint">
              <Icon name="crop_landscape" size={14} />
              {t('feed.landscape_hint')}
            </span>
          )}

          {/* Bottom overlay — creator, caption and playback controls. The
              overlay's own padding keeps the rail strip on the right free. */}
          <div className="feed-overlay pointer-events-none absolute bottom-0 left-0 right-0 z-20 bg-gradient-to-b from-gradient-video-start to-gradient-video-end">
            <div className="pointer-events-auto mb-2 flex items-center gap-2">
              <Link
                className="truncate text-body-md font-semibold text-text-primary hover:underline"
                to={`/profile/${video.author.id}`}
              >
                @{video.author.username ?? video.author.displayName}
              </Link>
              <FollowButton
                displayName={video.author.displayName}
                initialIsFollowing={video.author.isFollowing ?? false}
                size="sm"
                userId={video.author.id}
              />
            </div>
            <p className="mb-3 text-body-sm text-text-primary/95">
              {video.description ?? video.title}
            </p>
            <div className="pointer-events-auto flex items-center gap-2">
              <SeekBar
                className="flex-1"
                currentTime={currentTime}
                duration={totalDuration}
                onSeek={handleSeek}
              />
              <span className="w-20 text-right text-caption-sm tabular-nums text-text-secondary">
                {formatDuration(Math.floor(currentTime))} / {formatDuration(Math.floor(totalDuration))}
              </span>
              <MuteToggle
                className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                muted={muted}
                onToggle={onToggleMute}
              />
            </div>
          </div>

          {/* Click-anywhere play/pause (below the control overlay) */}
          <button
            aria-label={playLabel}
            className={`absolute inset-0 z-10 flex items-center justify-center text-text-primary/80 transition-opacity ${
              paused ? 'opacity-80' : 'opacity-0 hover:opacity-80 focus-visible:opacity-100'
            }`}
            onClick={togglePlayback}
            type="button"
          >
            <Icon className="text-icon-2xl" name={paused ? 'play_arrow' : 'pause'} />
          </button>

          {/* Interaction rail — anchored to the video rectangle, bottom-right */}
          <div className="feed-rail">
            <InteractionRail
              author={video.author}
              shareUrl={video.shareUrl}
              stats={interactionStats}
              videoId={video.id}
              onOpenComments={() => onOpenComments(video.id, interactionStats.commentCount)}
              onShareResolved={handleShareRequest}
            />
          </div>
        </div>
      </div>

      {/* Fallback share sheet (native share is attempted first) */}
      {shareDialogUrl && (
        <ShareMenu
          url={shareDialogUrl}
          title={video.title}
          videoId={video.id}
          onClose={() => setShareDialogUrl(null)}
          onShared={handleShared}
        />
      )}
    </article>
  );
}

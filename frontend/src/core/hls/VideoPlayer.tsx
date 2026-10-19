import Hls from 'hls.js';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type { Video } from '../types';
import { useTranslation } from '../i18n';
import { Button, Icon } from '../ui';
import { logger } from '../logger';
import { useDocumentVisible } from '../utils/hooks/useDocumentVisible';

/** Imperative controls exposed to media-control UIs (seek bar, mute, …). */
export interface VideoPlayerHandle {
  /** Seeks the underlying media element (seconds, clamped to >= 0). */
  seek(timeSeconds: number): void;
  /** The raw media element (for advanced controls/tests). */
  getElement(): HTMLVideoElement | null;
}

/** Props for the VideoPlayer component. */
interface VideoPlayerProps {
  /** Video metadata including stream URL. */
  video: Video;
  /** Whether playback should be paused. */
  paused: boolean;
  /** Additional CSS classes. */
  className?: string;
  /** Show native browser controls. */
  controls?: boolean;
  /** Mute state; videos start muted (autoplay-friendly, design default). */
  muted?: boolean;
  /**
   * Whether this player may stream at all (default `true`).
   *
   * `false` keeps the poster only — no `<video src>`, no HLS instance, no
   * bytes. The feed uses this for every item except the engaged one (hovered
   * on fine pointers, snapped/visible on touch devices).
   */
  active?: boolean;
  /** How the media fills its box: `contain` (letterbox) or `cover` (crop). */
  fit?: 'cover' | 'contain';
  /** Repeat playback when the media ends (default `true`, legacy behaviour). */
  loop?: boolean;
  /**
   * Processing status of the video (`pending|processing|queued|ready|
   * rejected|failed`). Used for the empty-`streamUrl` state so a not-yet-ready
   * video shows a message instead of a never-ending spinner.
   */
  status?: string;
  /** Callback fired on timeupdate with current time and duration. */
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  /** Callback fired when video metadata is loaded. */
  onLoadedMetadata?: (duration: number) => void;
  /** Callback fired when video starts playing. */
  onPlay?: () => void;
  /** Callback fired when video is paused (also after a blocked autoplay). */
  onPause?: () => void;
  /** Callback fired when video encounters an error. */
  onError?: (error: Error) => void;
  /** Whether to show loading spinner. */
  showLoading?: boolean;
  /**
   * Optional click surface that toggles playback (feed). When provided, a
   * centered play/pause affordance is rendered over the video; it is hidden
   * while loading or after a fatal error so it never competes with the
   * spinner/error overlay.
   */
  onTogglePlay?: () => void;
}

/**
 * Bounded recovery budget for fatal HLS errors. Network errors re-try
 * `startLoad()` with a small backoff; media errors use `recoverMediaError()`.
 * After the budget is exhausted the error overlay is shown instead of
 * spinning forever (user report: "Lädt dauerhaft").
 */
const MAX_HLS_RETRIES = 3;

/** Returns the i18n key of the message for a not-yet-playable video status. */
function playbackStatusKey(status?: string): string {
  switch (status) {
    case 'pending':
    case 'processing':
    case 'queued':
      return 'player.status.processing';
    case 'rejected':
      return 'player.status.rejected';
    case 'failed':
      return 'player.status.failed';
    default:
      return 'player.status.no_stream';
  }
}

/** True for statuses that are expected to become playable later. */
function isProcessingStatus(status?: string): boolean {
  return status === 'pending' || status === 'processing' || status === 'queued';
}

/** Loading spinner overlay component (never blocks the click surface). */
function LoadingSpinner() {
  return (
    <div className="video-player__loading">
      <div className="video-player__spinner animate-spin" />
    </div>
  );
}

/** Progress note for videos whose stream is not ready yet. */
function StatusOverlay({ status }: { status?: string }) {
  const { t } = useTranslation();
  const processing = isProcessingStatus(status);
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-video-bg z-30 p-4 text-center">
      <Icon
        name={processing ? 'hourglass_top' : 'error'}
        size={40}
        className={processing ? 'text-primary/80' : 'text-text-primary/60'}
      />
      <p className="text-text-primary/70 text-body-sm" role="status">
        {t(playbackStatusKey(status))}
      </p>
    </div>
  );
}

/** Error overlay component with retry button. */
interface ErrorOverlayProps {
  onRetry: () => void;
}

function ErrorOverlay({ onRetry }: ErrorOverlayProps) {
  const { t } = useTranslation();
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-video-bg z-30 p-4 text-center">
      <Icon name="error" size={40} className="text-text-primary/60" />
      <p className="text-text-primary/70 text-body-sm" role="alert">
        {t('player.error.load')}
      </p>
      <Button variant="primary" size="md" onClick={onRetry}>
        {t('player.error.retry')}
      </Button>
    </div>
  );
}

/**
 * Video player component with HLS.js support for .m3u8 streams.
 *
 * **Lazy media source** (streaming budget): the source is only attached while
 * the player is `active` (page/item visible, tab visible) *and* playback is
 * actually wanted (`!paused` or playback has started). A paused player that
 * was never started keeps its poster and downloads nothing — profile grids,
 * discover cards and off-screen feed items therefore stay byte-free. On every
 * deactivation the pipeline is torn down (`pause()` + remove `src` + `load()`,
 * HLS `destroy()`), the playback position is remembered and restored on the
 * next activation.
 *
 * Fatal network/media errors are retried at most {@link MAX_HLS_RETRIES}
 * times; afterwards the user sees a real error overlay whose retry rebuilds
 * the whole HLS instance (destroy + fresh init) instead of calling
 * `element.load()` on a dead pipeline. Log lines never contain stream URLs
 * (query strings could carry tokens).
 *
 * The loading spinner is tied to `sourceEnabled`: an inactive/paused player
 * that is not streaming (poster-only, e.g. an unhovered profile/discover
 * tile) never spins — it shows the poster or the status overlay instead.
 */
export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(function VideoPlayer(
  {
    video,
    paused,
    className,
    controls = false,
    muted = true,
    active = true,
    fit = 'cover',
    loop = true,
    status,
    onTimeUpdate,
    onLoadedMetadata,
    onPlay,
    onPause,
    onError,
    showLoading = true,
    onTogglePlay,
  },
  ref,
) {
  const { t } = useTranslation();
  const elementRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onLoadedMetadataRef = useRef(onLoadedMetadata);
  const onPlayRef = useRef(onPlay);
  const onPauseRef = useRef(onPause);
  const onErrorRef = useRef(onError);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  /** Video id that already produced a `play` event (freeze frame on pause). */
  const [startedVideoId, setStartedVideoId] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Last playback position, restored when the source is re-attached. */
  const resumeRef = useRef<{ videoId: string; time: number } | null>(null);
  const pausedRef = useRef(paused);

  const documentVisible = useDocumentVisible();
  const hasSource = typeof video.streamUrl === 'string' && video.streamUrl.trim().length > 0;
  /** The player is allowed to stream (item engaged + tab visible). */
  const canStream = active && documentVisible;
  /** There is something to stream right now. */
  const streamEnabled = canStream && hasSource;
  const hasStarted = startedVideoId === video.id;
  /**
   * Attach the source only when playback is wanted: not paused, or paused
   * after playback started once (freeze frame). A never-started paused player
   * shows the poster and downloads nothing.
   */
  const sourceEnabled = streamEnabled && (!paused || hasStarted);

  useImperativeHandle(
    ref,
    () => ({
      seek(timeSeconds: number) {
        const element = elementRef.current;
        if (element && Number.isFinite(timeSeconds)) {
          element.currentTime = Math.max(0, timeSeconds);
        }
      },
      getElement() {
        return elementRef.current;
      },
    }),
    [],
  );

  // Keep refs updated
  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
    onLoadedMetadataRef.current = onLoadedMetadata;
    onPlayRef.current = onPlay;
    onPauseRef.current = onPause;
    onErrorRef.current = onError;
  }, [onTimeUpdate, onLoadedMetadata, onPlay, onPause, onError]);

  // `paused` is read from async HLS callbacks (MANIFEST_PARSED) — mirror it.
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  // React does not reliably re-apply the muted attribute after mount; assign
  // it on the element directly so the toggle always takes effect.
  useEffect(() => {
    const element = elementRef.current;
    if (element) {
      element.muted = muted;
    }
  }, [muted, reloadToken]);

  // Initialize HLS or native video. `reloadToken` forces a full rebuild after
  // an error retry (destroy + fresh instance, not just element.load()).
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    isMountedRef.current = true;
    element.controls = controls;

    // No stream wanted (inactive item, hidden tab, paused before first start,
    // or a not-yet-ready video): keep the poster, download nothing.
    if (!sourceEnabled) {
      return;
    }

    // Deferred so the synchronous state resets do not run directly inside
    // the effect body (same pattern as the feed page).
    void Promise.resolve().then(() => {
      if (!isMountedRef.current) return;
      setIsLoading(true);
      setHasError(false);
    });

    let networkRetries = 0;
    let mediaRetries = 0;

    const clearRetryTimeout = () => {
      if (retryTimeoutRef.current !== null) {
        clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
    };

    const fail = () => {
      cleanup();
      if (!isMountedRef.current) return;
      setHasError(true);
      setIsLoading(false);
      onErrorRef.current?.(new Error('Video playback failed'));
    };

    const cleanup = () => {
      clearRetryTimeout();
      hlsRef.current?.destroy();
      hlsRef.current = null;
      element.pause();
      element.removeAttribute('src');
      element.load();
    };

    // Remember where playback stopped so re-activation continues there
    // instead of restarting from zero.
    const rememberPosition = () => {
      const position = element.currentTime;
      if (!Number.isFinite(position) || position <= 0.25) return;
      const mediaDuration = element.duration;
      const nearEnd =
        Number.isFinite(mediaDuration) && mediaDuration > 0 && position >= mediaDuration - 0.25;
      if (!nearEnd) {
        resumeRef.current = { videoId: video.id, time: position };
      }
    };

    const restorePosition = () => {
      const saved = resumeRef.current;
      if (!saved || saved.videoId !== video.id) return;
      resumeRef.current = null;
      const mediaDuration = element.duration;
      if (Number.isFinite(mediaDuration) && mediaDuration > 0 && saved.time < mediaDuration - 0.25) {
        element.currentTime = saved.time;
      }
    };

    element.addEventListener('loadedmetadata', restorePosition);

    const isHls = video.streamUrl.includes('.m3u8');

    if (isHls && !element.canPlayType('application/vnd.apple.mpegurl') && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
      });

      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!isMountedRef.current) return;
        // Respect a manual pause/`autoplay=false`: never start on our own.
        if (pausedRef.current) {
          setIsLoading(false);
          return;
        }
        element.play().catch((error: unknown) => {
          // Autoplay can be blocked; surface it as "ready but paused", never
          // as a permanent spinner.
          if (!isMountedRef.current) return;
          setIsLoading(false);
          onPauseRef.current?.();
          logger.debug('[Swipe] VideoPlayer', 'Autoplay was blocked', {
            videoId: video.id,
            errorName: error instanceof Error ? error.name : 'unknown',
          });
        });
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!isMountedRef.current || !data.fatal) return;

        switch (data.type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            networkRetries += 1;
            if (networkRetries <= MAX_HLS_RETRIES) {
              const backoffMs = 500 * 2 ** (networkRetries - 1);
              clearRetryTimeout();
              retryTimeoutRef.current = setTimeout(() => {
                if (isMountedRef.current && hlsRef.current === hls) {
                  // Log metadata only — never the stream URL (it may carry a
                  // signed query string).
                  logger.debug('[Swipe] VideoPlayer', 'Retrying HLS network load', {
                    videoId: video.id,
                    attempt: networkRetries,
                    details: data.details,
                  });
                  hls.startLoad();
                }
              }, backoffMs);
            } else {
              fail();
            }
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
            mediaRetries += 1;
            if (mediaRetries <= MAX_HLS_RETRIES) {
              hls.recoverMediaError();
            } else {
              fail();
            }
            break;
          default:
            fail();
            break;
        }
      });

      hls.loadSource(video.streamUrl);
      hls.attachMedia(element);
    } else {
      element.src = video.streamUrl;
      element.load();
    }

    return () => {
      isMountedRef.current = false;
      rememberPosition();
      element.removeEventListener('loadedmetadata', restorePosition);
      cleanup();
    };
  }, [controls, sourceEnabled, reloadToken, video.id, video.streamUrl]);

  // Handle play/pause and timeupdate
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    const handleTimeUpdate = () => {
      onTimeUpdateRef.current?.(element.currentTime, element.duration || 0);
    };

    const handleLoadedMetadata = () => {
      if (!isMountedRef.current) return;
      setIsLoading(false);
      onLoadedMetadataRef.current?.(element.duration || 0);
    };

    const handlePlay = () => {
      if (!isMountedRef.current) return;
      setStartedVideoId(video.id);
      onPlayRef.current?.();
    };

    const handlePause = () => {
      // Programmatic pauses during cleanup/detach must not surface as user
      // pauses (the feed would forget its playback intent).
      if (!isMountedRef.current) return;
      onPauseRef.current?.();
    };

    const handleError = () => {
      if (!isMountedRef.current) return;
      setHasError(true);
      setIsLoading(false);
      const error = new Error(element.error?.message || 'Video playback error');
      onErrorRef.current?.(error);
    };

    const handleWaiting = () => {
      if (!isMountedRef.current) return;
      setIsLoading(true);
    };

    const handleCanPlay = () => {
      if (!isMountedRef.current) return;
      setIsLoading(false);
    };

    element.addEventListener('timeupdate', handleTimeUpdate);
    element.addEventListener('loadedmetadata', handleLoadedMetadata);
    element.addEventListener('play', handlePlay);
    element.addEventListener('pause', handlePause);
    element.addEventListener('error', handleError);
    element.addEventListener('waiting', handleWaiting);
    element.addEventListener('canplay', handleCanPlay);

    if (streamEnabled) {
      if (paused) {
        element.pause();
      } else {
        const playPromise = element.play();
        if (playPromise) {
          playPromise.catch(() => {
            if (!isMountedRef.current) return;
            setIsLoading(false);
            onPauseRef.current?.();
          });
        }
      }
    }

    return () => {
      element.removeEventListener('timeupdate', handleTimeUpdate);
      element.removeEventListener('loadedmetadata', handleLoadedMetadata);
      element.removeEventListener('play', handlePlay);
      element.removeEventListener('pause', handlePause);
      element.removeEventListener('error', handleError);
      element.removeEventListener('waiting', handleWaiting);
      element.removeEventListener('canplay', handleCanPlay);
    };
  }, [paused, video.id, reloadToken, streamEnabled]);

  // Retry rebuilds the HLS pipeline from scratch.
  const handleRetry = useCallback(() => {
    setHasError(false);
    setIsLoading(true);
    setReloadToken((token) => token + 1);
  }, []);

  return (
    <div className={`relative ${className || ''}`}>
      <video
        ref={elementRef}
        className={`w-full h-full bg-video-bg ${fit === 'contain' ? 'object-contain' : 'object-cover'}`}
        poster={video.thumbnailUrl ?? undefined}
        playsInline
        loop={loop}
        muted={muted}
        preload="none"
        aria-label={video.title}
        disablePictureInPicture
        disableRemotePlayback
      />
      {canStream && !hasSource && <StatusOverlay status={status} />}
      {sourceEnabled && showLoading && isLoading && !paused && !hasError && <LoadingSpinner />}
      {onTogglePlay && !hasError && (
        <button
          aria-label={t(paused ? 'player.a11y.play' : 'player.a11y.pause')}
          className="video-player__toggle"
          data-loading={sourceEnabled && isLoading}
          data-paused={paused}
          onClick={onTogglePlay}
          type="button"
        >
          <Icon
            className="video-player__toggle-icon"
            name={paused ? 'play_arrow' : 'pause'}
          />
        </button>
      )}
      {streamEnabled && hasError && <ErrorOverlay onRetry={handleRetry} />}
    </div>
  );
});

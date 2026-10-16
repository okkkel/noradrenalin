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
  /** Callback fired when video is paused. */
  onPause?: () => void;
  /** Callback fired when video encounters an error. */
  onError?: (error: Error) => void;
  /** Whether to show loading spinner. */
  showLoading?: boolean;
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

/** Loading spinner overlay component. */
function LoadingSpinner() {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-video-bg z-10">
      <div className="w-10 h-10 border-3 border-primary/30 border-t-primary rounded-full animate-spin" />
    </div>
  );
}

/** Progress note for videos whose stream is not ready yet. */
function StatusOverlay({ status }: { status?: string }) {
  const { t } = useTranslation();
  const processing = isProcessingStatus(status);
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-video-bg z-10 p-4 text-center">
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
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-video-bg z-10 p-4 text-center">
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
 * Fatal network/media errors are retried at most {@link MAX_HLS_RETRIES}
 * times; afterwards the user sees a real error overlay whose retry rebuilds
 * the whole HLS instance (destroy + fresh init) instead of calling
 * `element.load()` on a dead pipeline. Log lines never contain stream URLs
 * (query strings could carry tokens).
 */
export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(function VideoPlayer(
  {
    video,
    paused,
    className,
    controls = false,
    muted = true,
    status,
    onTimeUpdate,
    onLoadedMetadata,
    onPlay,
    onPause,
    onError,
    showLoading = true,
  },
  ref,
) {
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
  const isMountedRef = useRef(true);
  const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasSource = typeof video.streamUrl === 'string' && video.streamUrl.trim().length > 0;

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

    // No stream yet (processing/rejected/failed): render the status overlay
    // instead of initialising a doomed pipeline. Neither loading nor error
    // state matters while there is no source (see render below).
    if (!hasSource) {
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
        element.play().catch((error: unknown) => {
          // Autoplay can be blocked; surface it as "ready but paused", never
          // as a permanent spinner.
          if (!isMountedRef.current) return;
          setIsLoading(false);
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
      cleanup();
    };
  }, [controls, hasSource, reloadToken, video.id, video.streamUrl]);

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
      onPlayRef.current?.();
    };

    const handlePause = () => {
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

    if (paused) {
      element.pause();
    } else {
      const playPromise = element.play();
      if (playPromise) {
        playPromise.catch(() => {
          setIsLoading(false);
        });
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
  }, [paused, video.id, reloadToken]);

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
        className="w-full h-full object-cover bg-video-bg"
        poster={video.thumbnailUrl ?? undefined}
        playsInline
        loop
        muted={muted}
        preload="metadata"
        aria-label={video.title}
        disablePictureInPicture
        disableRemotePlayback
      />
      {!hasSource && <StatusOverlay status={status} />}
      {hasSource && showLoading && isLoading && !hasError && <LoadingSpinner />}
      {hasSource && hasError && <ErrorOverlay onRetry={handleRetry} />}
    </div>
  );
});

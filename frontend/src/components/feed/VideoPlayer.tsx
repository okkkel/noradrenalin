import Hls from 'hls.js';
import { useEffect, useRef, useState } from 'react';
import type { Video } from '../../types';
import { Button } from '../ui';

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

/** Loading spinner overlay component. */
function LoadingSpinner() {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-video-bg z-10">
      <div className="w-10 h-10 border-3 border-primary/30 border-t-primary rounded-full animate-spin" />
    </div>
  );
}

/** Error overlay component with retry button. */
interface ErrorOverlayProps {
  onRetry: () => void;
}

function ErrorOverlay({ onRetry }: ErrorOverlayProps) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-video-bg z-10 p-4 text-center">
      <span className="material-symbols-outlined text-text-primary/60 text-5xl">error</span>
      <p className="text-text-primary/70 text-body-sm">Unable to load video</p>
      <Button variant="primary" size="md" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

/**
 * Video player component with HLS.js support for .m3u8 streams.
 */
export function VideoPlayer({
  video,
  paused,
  className,
  controls = false,
  onTimeUpdate,
  onLoadedMetadata,
  onPlay,
  onPause,
  onError,
  showLoading = true,
}: VideoPlayerProps) {
  const elementRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onLoadedMetadataRef = useRef(onLoadedMetadata);
  const onPlayRef = useRef(onPlay);
  const onPauseRef = useRef(onPause);
  const onErrorRef = useRef(onError);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const isMountedRef = useRef(true);

  // Keep refs updated
  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
    onLoadedMetadataRef.current = onLoadedMetadata;
    onPlayRef.current = onPlay;
    onPauseRef.current = onPause;
    onErrorRef.current = onError;
  }, [onTimeUpdate, onLoadedMetadata, onPlay, onPause, onError]);

  // Initialize HLS or native video
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    isMountedRef.current = true;
    setIsLoading(true);
    setHasError(false);
    element.controls = controls;

    const cleanup = () => {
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
        element.play().catch(() => undefined);
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!isMountedRef.current) return;
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              hls.startLoad();
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              hls.recoverMediaError();
              break;
            default:
              cleanup();
              setHasError(true);
              setIsLoading(false);
              break;
          }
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
  }, [controls, video.id, video.streamUrl]);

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
  }, [paused, video.id]);

  const handleRetry = () => {
    setHasError(false);
    setIsLoading(true);
    elementRef.current?.load();
  };

  return (
    <div className={`relative ${className || ''}`}>
      <video
        ref={elementRef}
        className="w-full h-full object-cover bg-video-bg"
        poster={video.thumbnailUrl ?? undefined}
        playsInline
        loop
        muted
        preload="metadata"
        aria-label={video.title}
        disablePictureInPicture
        disableRemotePlayback
      />
      {showLoading && isLoading && !hasError && <LoadingSpinner />}
      {hasError && <ErrorOverlay onRetry={handleRetry} />}
    </div>
  );
}
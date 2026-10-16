import { useState, useCallback, useEffect } from 'react';

export interface VideoPlayerState {
  paused: boolean;
  currentTime: number;
  duration: number;
  progressPercent: number;
  loading: boolean;
  error: boolean;
}

export interface VideoPlayerActions {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seek: (time: number) => void;
  setPaused: (paused: boolean | ((prev: boolean) => boolean)) => void;
  setCurrentTime: (time: number | ((prev: number) => number)) => void;
  setDuration: (duration: number | ((prev: number) => number)) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: boolean) => void;
  reset: () => void;
}

/**
 * Hook for managing video player state
 */
export function useVideoPlayer(initialPaused = false): VideoPlayerState & VideoPlayerActions {
  const [paused, setPausedState] = useState(initialPaused);
  const [currentTime, setCurrentTimeState] = useState(0);
  const [duration, setDurationState] = useState(0);
  const [loading, setLoadingState] = useState(true);
  const [error, setErrorState] = useState(false);

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

  const setPaused = useCallback((paused: boolean | ((prev: boolean) => boolean)) => {
    setPausedState(paused);
  }, []);

  const setCurrentTime = useCallback((time: number | ((prev: number) => number)) => {
    setCurrentTimeState(time);
  }, []);

  const setDuration = useCallback((duration: number | ((prev: number) => number)) => {
    setDurationState(duration);
  }, []);

  const setLoading = useCallback((loading: boolean) => {
    setLoadingState(loading);
  }, []);

  const setError = useCallback((error: boolean) => {
    setErrorState(error);
  }, []);

  const play = useCallback(() => {
    setPausedState(false);
  }, []);

  const pause = useCallback(() => {
    setPausedState(true);
  }, []);

  const togglePlay = useCallback(() => {
    setPausedState((prev) => !prev);
  }, []);

  const seek = useCallback((time: number) => {
    setCurrentTimeState(Math.max(0, Math.min(time, duration)));
  }, [duration]);

  const reset = useCallback(() => {
    setPausedState(true);
    setCurrentTimeState(0);
    setDurationState(0);
    setLoadingState(true);
    setErrorState(false);
  }, []);

  return {
    paused,
    currentTime,
    duration,
    progressPercent,
    loading,
    error,
    play,
    pause,
    togglePlay,
    seek,
    setPaused,
    setCurrentTime,
    setDuration,
    setLoading,
    setError,
    reset,
  };
}

/**
 * Hook for keyboard controls
 */
export function useVideoKeyboardControls(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  paused: boolean,
  togglePlay: () => void,
  seek: (time: number) => void,
  currentTime: number,
  duration: number
) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!videoRef.current) return;

      const video = videoRef.current;
      const seekAmount = 10; // seconds

      switch (event.key) {
        case ' ':
        case 'k':
          event.preventDefault();
          togglePlay();
          break;
        case 'ArrowLeft':
          event.preventDefault();
          seek(Math.max(0, currentTime - seekAmount));
          break;
        case 'ArrowRight':
          event.preventDefault();
          seek(Math.min(duration, currentTime + seekAmount));
          break;
        case 'ArrowUp':
          event.preventDefault();
          video.volume = Math.min(1, video.volume + 0.1);
          break;
        case 'ArrowDown':
          event.preventDefault();
          video.volume = Math.max(0, video.volume - 0.1);
          break;
        case 'm':
          video.muted = !video.muted;
          break;
        case 'f':
          if (video.requestFullscreen) {
            video.requestFullscreen();
          }
          break;
        case '0':
        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
        case '6':
        case '7':
        case '8':
        case '9':
          if (duration > 0) {
            const percent = parseInt(event.key, 10) * 10;
            seek((duration * percent) / 100);
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [videoRef, paused, togglePlay, seek, currentTime, duration]);
}

/** Available playback speed options. */
const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/**
 * Hook for video playback rate
 */
export function usePlaybackRate(videoRef: React.RefObject<HTMLVideoElement | null>) {
  const [rate, setRate] = useState(1);

  const changeRate = useCallback(
    (newRate: number) => {
      if (videoRef.current && (PLAYBACK_RATES as readonly number[]).includes(newRate)) {
        videoRef.current.playbackRate = newRate;
        setRate(newRate);
      }
    },
    [videoRef]
  );

  const cycleRate = useCallback(() => {
    const currentIndex = PLAYBACK_RATES.indexOf(rate as (typeof PLAYBACK_RATES)[number]);
    const nextIndex = (currentIndex + 1) % PLAYBACK_RATES.length;
    changeRate(PLAYBACK_RATES[nextIndex]);
  }, [rate, changeRate]);

  return { rate, availableRates: PLAYBACK_RATES, changeRate, cycleRate };
}
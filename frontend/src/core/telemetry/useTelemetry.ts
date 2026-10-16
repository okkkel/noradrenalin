import { useCallback, useEffect } from 'react';
import { telemetryService } from './telemetryService';
import { logger } from '../logger';

/**
 * Custom hook for tracking user interactions and sending them to the backend in batches.
 *
 * Initializes the TelemetryService with:
 * - 30-second periodic flush interval
 * - localStorage persistence for offline resilience
 * - sendBeacon on page unload/visibility change for guaranteed delivery
 * - Auto-flush after TELEMETRY_VIEW_FLUSH_THRESHOLD tracked views (default: 5)
 *
 * Returns tracker functions:
 * - `trackView(videoId)`: Records a video view (sent after minimum watch time threshold).
 * - `trackLike(videoId)`: Records a like interaction.
 * - `trackUnlike(videoId)`: Records an unlike interaction.
 * - `trackSkip(videoId)`: Records a skip (swipe away).
 * - `trackWatchTime(videoId, ms)`: Records watch time in milliseconds.
 */
export function useTelemetry(): {
  trackView: (videoId: string) => void;
  trackLike: (videoId: string) => void;
  trackUnlike: (videoId: string) => void;
  trackSkip: (videoId: string) => void;
  trackWatchTime: (videoId: string, ms: number) => void;
} {
  useEffect(() => {
    logger.debug('[Swipe] useTelemetry', 'Initializing telemetry service');
    telemetryService.init();

    return () => {
      logger.debug('[Swipe] useTelemetry', 'Cleaning up telemetry service');
      telemetryService.destroy();
    };
  }, []);

  const trackView = useCallback((videoId: string): void => {
    telemetryService.trackView(videoId);
  }, []);

  const trackLike = useCallback((videoId: string): void => {
    telemetryService.trackLike(videoId);
  }, []);

  const trackUnlike = useCallback((videoId: string): void => {
    telemetryService.trackUnlike(videoId);
  }, []);

  const trackSkip = useCallback((videoId: string): void => {
    telemetryService.trackSkip(videoId);
  }, []);

  const trackWatchTime = useCallback((videoId: string, ms: number): void => {
    telemetryService.trackWatchTime(videoId, ms);
  }, []);

  return {
    trackView,
    trackLike,
    trackUnlike,
    trackSkip,
    trackWatchTime,
  };
}

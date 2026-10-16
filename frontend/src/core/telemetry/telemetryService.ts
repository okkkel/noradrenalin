import { telemetryApi } from './api';
import type { TelemetryEvent, TelemetryEventType } from '../types';
import { TELEMETRY_MIN_WATCH_MS, TELEMETRY_VIEW_FLUSH_THRESHOLD } from '../../constants/telemetry';
import { logger } from '../logger';
import { getAccessToken } from '../api-client';

const STORAGE_KEY = 'swipe:telemetry:buffer';
const VIEW_COUNTED_STORAGE_PREFIX = 'swipe:viewcounted:';

/**
 * Buffers telemetry events and sends them to the API in batches.
 * Persists buffer to localStorage for offline resilience.
 * Flushes every 30 seconds or after TELEMETRY_VIEW_FLUSH_THRESHOLD tracked view events.
 * Uses navigator.sendBeacon on page unload for guaranteed delivery.
 *
 * Additionally fires fire-and-forget `POST /api/videos/{id}/view` calls for
 * buffered view events (1× per video per session, see `reportViewCounts`).
 */
export class TelemetryService {
  private buffer: TelemetryEvent[] = [];
  private viewsSinceFlush = 0;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private isInitialized = false;

  constructor() {
    this.loadFromStorage();
  }

  /**
   * Initializes the periodic flush timer.
   * Should be called once when the app starts.
   */
  init(): void {
    if (this.isInitialized) return;
    this.isInitialized = true;

    this.flushTimer = setInterval(() => {
      void this.flush();
    }, 30000); // 30 seconds

    // Flush on page unload using sendBeacon
    window.addEventListener('beforeunload', () => {
      this.flushSync();
    });

    // Also flush on visibility change (tab hidden/closed)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.flushSync();
      }
    });

    logger.telemetry('TelemetryService initialized', { 
      intervalMs: 30000, 
      viewFlushThreshold: TELEMETRY_VIEW_FLUSH_THRESHOLD,
      initialBufferSize: this.buffer.length 
    });
  }

  /**
   * Loads persisted events from localStorage.
   */
  private loadFromStorage(): void {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          // Only keep events from the last 24 hours
          const cutoff = Date.now() - 24 * 60 * 60 * 1000;
          this.buffer = parsed.filter((e: TelemetryEvent) => e.timestamp > cutoff);
          logger.telemetry('Telemetry buffer loaded from localStorage', { count: this.buffer.length });
        }
      }
    } catch (error) {
      logger.warn('[Swipe] Telemetry', 'Failed to load telemetry buffer from localStorage', error);
      this.buffer = [];
    }
  }

  /**
   * Persists current buffer to localStorage.
   */
  private saveToStorage(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.buffer));
    } catch (error) {
      logger.warn('[Swipe] Telemetry', 'Failed to save telemetry buffer to localStorage', error);
    }
  }

  /**
   * Records a telemetry event.
   * Discards watch_time events below TELEMETRY_MIN_WATCH_MS.
   */
  track(videoId: string, eventType: TelemetryEventType, watchTimeMs?: number): void {
    if (eventType === 'watch_time' && (watchTimeMs === undefined || watchTimeMs < TELEMETRY_MIN_WATCH_MS)) {
      return;
    }

    const event: TelemetryEvent = {
      videoId,
      eventType,
      watchTimeMs,
      timestamp: Date.now(),
    };

    this.buffer.push(event);
    this.saveToStorage();
    logger.telemetry('Event tracked', { videoId, eventType, watchTimeMs, bufferSize: this.buffer.length });

    if (eventType === 'view') {
      this.viewsSinceFlush += 1;
    }

    if (this.viewsSinceFlush >= TELEMETRY_VIEW_FLUSH_THRESHOLD) {
      void this.flush();
    }
  }

  /**
   * Convenience method for tracking like events.
   */
  trackLike(videoId: string): void {
    this.track(videoId, 'like');
  }

  /**
   * Convenience method for tracking unlike events.
   */
  trackUnlike(videoId: string): void {
    this.track(videoId, 'unlike');
  }

  /**
   * Convenience method for tracking view events.
   */
  trackView(videoId: string): void {
    this.track(videoId, 'view');
  }

  /**
   * Convenience method for tracking skip events.
   */
  trackSkip(videoId: string): void {
    this.track(videoId, 'skip');
  }

  /**
   * Convenience method for tracking watch_time events.
   */
  trackWatchTime(videoId: string, watchTimeMs: number): void {
    this.track(videoId, 'watch_time', watchTimeMs);
  }

  /**
   * Sends all buffered events to the telemetry API.
   * Errors are logged without blocking the UI.
   */
  async flush(): Promise<void> {
    if (this.buffer.length === 0) {
      return;
    }

    const eventsToSend = [...this.buffer];
    this.buffer = [];
    this.viewsSinceFlush = 0;
    this.saveToStorage();

    // View counting is independent of the batch result (fire-and-forget).
    this.reportViewCounts(eventsToSend);

    // timestamp is local only; the backend expects TelemetryEventPayload without it.
    const payload = {
      events: eventsToSend.map(({ videoId, eventType, watchTimeMs, userId }) => ({
        videoId,
        eventType,
        ...(watchTimeMs !== undefined ? { watchTimeMs } : {}),
        ...(userId !== undefined ? { userId } : {}),
      })),
    };

    try {
      logger.telemetry('Flushing batch', { count: eventsToSend.length });
      await telemetryApi.sendBatch(payload);
      logger.telemetry('Batch sent successfully', { count: eventsToSend.length });
    } catch (error) {
      logger.error('[Swipe] Telemetry', 'Failed to send telemetry batch', error);
      // Re-queue events on failure (prepend to maintain order)
      this.buffer.unshift(...eventsToSend);
      this.saveToStorage();
    }
  }

  /**
   * Synchronously flushes buffered events using navigator.sendBeacon as best-effort.
   * Called on page unload to avoid losing events.
   */
  flushSync(): void {
    if (this.buffer.length === 0) {
      return;
    }

    const eventsToSend = [...this.buffer];
    this.buffer = [];
    this.viewsSinceFlush = 0;
    this.saveToStorage();

    // Views are still counted when the page is closing (keepalive fetch).
    this.reportViewCounts(eventsToSend, { keepalive: true });

    const payload = {
      events: eventsToSend.map(({ videoId, eventType, watchTimeMs, userId }) => ({
        videoId,
        eventType,
        ...(watchTimeMs !== undefined ? { watchTimeMs } : {}),
        ...(userId !== undefined ? { userId } : {}),
      })),
    };

    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const success = navigator.sendBeacon('/api/telemetry/batch', blob);
    if (!success) {
      // sendBeacon failed (e.g., payload too large); re-queue events
      this.buffer.unshift(...eventsToSend);
      this.saveToStorage();
      logger.warn('[Swipe] Telemetry', 'sendBeacon failed, events re-queued', { count: eventsToSend.length });
    } else {
      logger.telemetry('flushSync sent via sendBeacon', { count: eventsToSend.length });
    }
  }

  /**
   * Fires fire-and-forget `POST /api/videos/{id}/view` calls for buffered view
   * events (review fix #1). Duplicates within the same flush are collapsed and
   * each video is counted at most once per browser session (sessionStorage key
   * `swipe:viewcounted:<videoId>`). Failures are logged, never retried; a 404
   * means the endpoint is not deployed yet.
   */
  private reportViewCounts(events: TelemetryEvent[], options: { keepalive?: boolean } = {}): void {
    // View counting needs browser storage and auth; skip in non-browser environments.
    if (typeof window === 'undefined') {
      return;
    }

    const seen = new Set<string>();
    for (const event of events) {
      if (event.eventType !== 'view' || seen.has(event.videoId)) {
        continue;
      }
      seen.add(event.videoId);
      this.reportViewCount(event.videoId, options.keepalive === true);
    }
  }

  /** Reports one view unless the video was already counted in this session. */
  private reportViewCount(videoId: string, keepalive: boolean): void {
    if (!this.markViewCounted(videoId)) {
      return;
    }
    void this.sendViewCount(videoId, keepalive);
  }

  /**
   * Marks the video as counted in sessionStorage.
   * Returns false when it was already counted; storage failures still count
   * the view (at-least-once) instead of dropping it.
   */
  private markViewCounted(videoId: string): boolean {
    const key = `${VIEW_COUNTED_STORAGE_PREFIX}${videoId}`;
    try {
      if (sessionStorage.getItem(key)) {
        return false;
      }
      sessionStorage.setItem(key, '1');
      return true;
    } catch (error) {
      logger.warn('[Swipe] Telemetry', 'sessionStorage unavailable for view dedup; counting anyway', error);
      return true;
    }
  }

  /** Sends the view-count request; no refresh/retry by design. */
  private async sendViewCount(videoId: string, keepalive: boolean): Promise<void> {
    try {
      const headers: Record<string, string> = {};
      const accessToken = getAccessToken();
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }

      const response = await fetch(`/api/videos/${encodeURIComponent(videoId)}/view`, {
        method: 'POST',
        credentials: 'include',
        headers,
        keepalive,
      });
      if (response.ok) {
        logger.telemetry('View counted', { videoId });
      } else if (response.status === 404) {
        logger.warn('[Swipe] Telemetry', 'View-count endpoint pending (404)', { videoId });
      } else {
        logger.warn('[Swipe] Telemetry', 'View-count POST failed', { videoId, status: response.status });
      }
    } catch (error) {
      logger.warn('[Swipe] Telemetry', 'View-count POST failed', { videoId, error });
    }
  }

  /**
   * Returns the current number of buffered events (for example, for tests).
   */
  getBufferSize(): number {
    return this.buffer.length;
  }

  /**
   * Clears the internal buffer (for example, for tests).
   */
  clearBuffer(): void {
    this.buffer = [];
    this.viewsSinceFlush = 0;
    this.saveToStorage();
  }

  /**
   * Cleans up timers and listeners.
   */
  destroy(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.isInitialized = false;
  }
}

export const telemetryService = new TelemetryService();

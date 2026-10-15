import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TelemetryService } from './telemetryService';
import { TELEMETRY_MIN_WATCH_MS, TELEMETRY_VIEW_FLUSH_THRESHOLD } from '../../constants/telemetry';

// Mock the telemetry API to avoid network calls in tests
vi.mock('./api', () => ({
  telemetryApi: {
    sendBatch: vi.fn().mockResolvedValue(undefined),
  },
}));

describe('TelemetryService', () => {
  let service: TelemetryService;

  beforeEach(() => {
    service = new TelemetryService();
  });

  it('should discard watch_time events when watchTimeMs < TELEMETRY_MIN_WATCH_MS', () => {
    expect(service.getBufferSize()).toBe(0);

    // Track watch_time below the threshold (for example, 500ms < 1000ms).
    service.track('video-1', 'watch_time', TELEMETRY_MIN_WATCH_MS - 1);
    expect(service.getBufferSize()).toBe(0);

    // Track watch_time with an undefined duration.
    service.track('video-1', 'watch_time', undefined);
    expect(service.getBufferSize()).toBe(0);
  });

  it('should accept watch_time events when watchTimeMs >= TELEMETRY_MIN_WATCH_MS', () => {
    service.track('video-1', 'watch_time', TELEMETRY_MIN_WATCH_MS);
    expect(service.getBufferSize()).toBe(1);

    service.track('video-1', 'watch_time', 5000);
    expect(service.getBufferSize()).toBe(2);
  });

  it('should buffer view, like, and skip events without threshold restriction', () => {
    service.track('video-1', 'view');
    service.track('video-1', 'like');
    service.track('video-1', 'skip');

    expect(service.getBufferSize()).toBe(3);
  });

  it('should flush automatically once TELEMETRY_VIEW_FLUSH_THRESHOLD views were tracked', () => {
    for (let i = 0; i < TELEMETRY_VIEW_FLUSH_THRESHOLD - 1; i += 1) {
      service.track(`video-${i}`, 'view');
    }
    // Below the threshold: views stay buffered.
    expect(service.getBufferSize()).toBe(TELEMETRY_VIEW_FLUSH_THRESHOLD - 1);

    // The threshold-th view triggers a flush (buffer is drained synchronously).
    service.track('video-last', 'view');
    expect(service.getBufferSize()).toBe(0);
  });

  it('should empty buffer upon flush', async () => {
    service.track('video-1', 'like');
    service.track('video-2', 'view');
    expect(service.getBufferSize()).toBe(2);

    await service.flush();
    expect(service.getBufferSize()).toBe(0);
  });
});

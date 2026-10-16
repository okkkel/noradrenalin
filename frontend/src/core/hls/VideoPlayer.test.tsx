// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VideoPlayer } from './VideoPlayer';
import type { Video } from '../types';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

interface FakeHlsInstance {
  startLoad: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  loadSource: ReturnType<typeof vi.fn>;
  attachMedia: ReturnType<typeof vi.fn>;
  recoverMediaError: ReturnType<typeof vi.fn>;
  emit(event: string, data: unknown): void;
}

const hlsMock = vi.hoisted(() => ({ instances: [] as FakeHlsInstance[] }));

// hls.js is mocked: jsdom has no MediaSource, so no real HLS playback runs
// in tests. The mock exposes instances so tests can emit synthetic errors.
vi.mock('hls.js', () => {
  class FakeHls {
    static isSupported = () => true;
    static Events = { MANIFEST_PARSED: 'manifestParsed', ERROR: 'error' };
    static ErrorTypes = {
      NETWORK_ERROR: 'networkError',
      MEDIA_ERROR: 'mediaError',
      OTHER_ERROR: 'otherError',
    };

    private handlers = new Map<string, Array<(event: string, data: unknown) => void>>();
    startLoad = vi.fn();
    destroy = vi.fn();
    loadSource = vi.fn();
    attachMedia = vi.fn();
    recoverMediaError = vi.fn();

    constructor() {
      hlsMock.instances.push(this as unknown as FakeHlsInstance);
    }

    on(event: string, handler: (event: string, data: unknown) => void): void {
      const list = this.handlers.get(event) ?? [];
      list.push(handler);
      this.handlers.set(event, list);
    }

    emit(event: string, data: unknown): void {
      for (const handler of this.handlers.get(event) ?? []) {
        handler(event, data);
      }
    }
  }
  return { default: FakeHls };
});

const video: Video = {
  id: 'v1',
  title: 'Clip',
  tags: [],
  durationSeconds: 30,
  thumbnailUrl: null,
  streamUrl: 'http://localhost/media/videos/v1/playlist.m3u8',
  shareUrl: '/video/v1',
  author: { id: 'u1', displayName: 'Lena' },
  createdAt: '2026-01-01T00:00:00Z',
  status: 'ready',
};

const fatalNetworkError = { fatal: true, type: 'networkError' };

describe('VideoPlayer', () => {
  beforeEach(() => {
    hlsMock.instances.length = 0;
  });

  it('retries fatal network errors at most three times, then shows the error overlay', () => {
    vi.useFakeTimers();
    try {
      render(<VideoPlayer paused video={video} />);
      const hls = hlsMock.instances[0];
      expect(hls).toBeTruthy();

      act(() => hls.emit('error', fatalNetworkError));
      act(() => vi.advanceTimersByTime(600));
      expect(hls.startLoad).toHaveBeenCalledTimes(1);

      act(() => hls.emit('error', fatalNetworkError));
      act(() => vi.advanceTimersByTime(1200));
      expect(hls.startLoad).toHaveBeenCalledTimes(2);

      act(() => hls.emit('error', fatalNetworkError));
      act(() => vi.advanceTimersByTime(2400));
      expect(hls.startLoad).toHaveBeenCalledTimes(3);

      // Fourth fatal error exceeds the budget → error overlay, no more retry.
      act(() => hls.emit('error', fatalNetworkError));
      expect(screen.getByText(/Couldn't load this video/)).toBeTruthy();
      expect(hls.destroy).toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(10_000));
      expect(hls.startLoad).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rebuilds the HLS instance when the retry button is pressed', () => {
    vi.useFakeTimers();
    try {
      render(<VideoPlayer paused video={video} />);
      const first = hlsMock.instances[0];

      act(() => first.emit('error', { fatal: true, type: 'otherError' }));
      expect(screen.getByText(/Couldn't load this video/)).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

      expect(hlsMock.instances.length).toBe(2);
      expect(hlsMock.instances[1]).not.toBe(first);
      expect(first.destroy).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers media errors with a bounded budget', () => {
    render(<VideoPlayer paused video={video} />);
    const hls = hlsMock.instances[0];

    act(() => hls.emit('error', { fatal: true, type: 'mediaError' }));
    act(() => hls.emit('error', { fatal: true, type: 'mediaError' }));
    expect(hls.recoverMediaError).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Couldn't load this video/)).toBeNull();

    act(() => hls.emit('error', { fatal: true, type: 'mediaError' }));
    act(() => hls.emit('error', { fatal: true, type: 'mediaError' }));
    expect(screen.getByText(/Couldn't load this video/)).toBeTruthy();
  });

  it('shows a processing note instead of a spinner when the stream is not ready', () => {
    render(<VideoPlayer paused status="processing" video={{ ...video, streamUrl: '' }} />);

    expect(screen.getByText('Video is still processing')).toBeTruthy();
    expect(hlsMock.instances.length).toBe(0);
  });

  it('explains a rejected video via its status', () => {
    render(<VideoPlayer paused status="rejected" video={{ ...video, streamUrl: '' }} />);

    expect(screen.getByText('This video was rejected')).toBeTruthy();
  });
});

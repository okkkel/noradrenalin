// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VideoPlayer } from './VideoPlayer';
import type { Video } from '../types';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(() => {
  cleanup();
  delete (document as { visibilityState?: unknown }).visibilityState;
});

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
      // `paused={false}` (playback wanted): sources are attached lazily now —
      // a paused player that never started intentionally keeps its poster.
      render(<VideoPlayer paused={false} video={video} />);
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
      render(<VideoPlayer paused={false} video={video} />);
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
    render(<VideoPlayer paused={false} video={video} />);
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

  it('keeps the poster and attaches no source while paused before the first start', () => {
    const posterized = { ...video, thumbnailUrl: 'http://localhost/thumb.jpg' };
    const { container } = render(<VideoPlayer paused video={posterized} />);

    const element = container.querySelector('video');
    expect(element?.getAttribute('src')).toBeNull();
    expect(element?.getAttribute('poster')).toBe('http://localhost/thumb.jpg');
    expect(hlsMock.instances.length).toBe(0);
  });

  it('shows no spinner while inactive or before the first start — only once a source is wanted', () => {
    const posterized = { ...video, thumbnailUrl: 'http://localhost/thumb.jpg' };
    const { container, rerender } = render(
      <VideoPlayer active={false} paused={false} video={posterized} />,
    );
    expect(container.querySelector('.animate-spin')).toBeNull();

    // Paused before the first start (e.g. an unhovered profile tile): poster.
    rerender(<VideoPlayer active paused video={posterized} />);
    expect(container.querySelector('.animate-spin')).toBeNull();

    // Playback wanted: the source attaches and the spinner may show.
    rerender(<VideoPlayer active paused={false} video={posterized} />);
    expect(container.querySelector('.animate-spin')).not.toBeNull();
    expect(hlsMock.instances.length).toBe(1);
  });

  it('attaches the source once playback is wanted', () => {
    const { rerender } = render(<VideoPlayer paused video={video} />);
    expect(hlsMock.instances.length).toBe(0);

    rerender(<VideoPlayer paused={false} video={video} />);
    expect(hlsMock.instances.length).toBe(1);
  });

  it('releases the source while the tab is hidden and re-attaches it when visible', () => {
    const { container } = render(<VideoPlayer paused={false} video={video} />);
    const element = container.querySelector('video');
    const first = hlsMock.instances[0];
    expect(first).toBeTruthy();

    act(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(first.destroy).toHaveBeenCalled();
    expect(element?.getAttribute('src')).toBeNull();

    act(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(hlsMock.instances.length).toBe(2);
  });

  it('detaches the source when the item is deactivated and restores it on re-activation', () => {
    const { rerender } = render(<VideoPlayer active paused={false} video={video} />);
    const first = hlsMock.instances[0];
    expect(first).toBeTruthy();

    rerender(<VideoPlayer active={false} paused={false} video={video} />);
    expect(first.destroy).toHaveBeenCalled();

    rerender(<VideoPlayer active paused={false} video={video} />);
    expect(hlsMock.instances.length).toBe(2);
  });

  it('offers one full-surface toggle that reports clicks when requested', () => {
    const onTogglePlay = vi.fn();
    render(<VideoPlayer onTogglePlay={onTogglePlay} paused video={video} />);

    fireEvent.click(screen.getByRole('button', { name: 'Play video' }));
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it('hides the spinner as soon as the media can play', () => {
    const { container } = render(<VideoPlayer paused={false} video={video} />);
    const element = container.querySelector('video');

    expect(container.querySelector('.video-player__spinner')).not.toBeNull();
    fireEvent.canPlay(element as HTMLVideoElement);
    expect(container.querySelector('.video-player__spinner')).toBeNull();
  });

  it('shows neither spinner nor play toggle behind a fatal error overlay', () => {
    const { container } = render(<VideoPlayer onTogglePlay={vi.fn()} paused={false} video={video} />);
    const hls = hlsMock.instances[0];

    act(() => hls.emit('error', { fatal: true, type: 'otherError' }));

    expect(screen.getByText(/Couldn't load this video/)).toBeTruthy();
    expect(container.querySelector('.video-player__spinner')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pause video' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play video' })).toBeNull();
  });

  it('never shows the spinner over a paused player', () => {
    const { container, rerender } = render(
      <VideoPlayer active paused={false} video={video} />,
    );
    const element = container.querySelector('video');
    fireEvent.play(element as HTMLVideoElement);
    expect(container.querySelector('.video-player__spinner')).not.toBeNull();

    // A manual pause while buffering hides the loader immediately (the source
    // stays attached for the freeze frame after the first play).
    rerender(<VideoPlayer active paused video={video} />);
    expect(container.querySelector('.video-player__spinner')).toBeNull();
  });
});

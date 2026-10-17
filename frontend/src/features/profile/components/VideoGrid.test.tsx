// @vitest-environment jsdom
/**
 * Profile grid tiles: real thumbnails at rest (never a spinner or a stream),
 * fine-pointer hover opens exactly one in-tile preview via the lazy
 * `VideoPlayer` gating, leaving tears it down again; broken/missing posters
 * fall back to a quiet gradient plane and touch devices stay poster-only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { VideoGrid } from './VideoGrid';
import type { Video } from '../../../core/types';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// The real player would try to attach an HLS pipeline; the stub records the
// props the gating handed it (id/active/paused) without any media behaviour.
vi.mock('../../../core/hls/VideoPlayer', () => ({
  VideoPlayer: ({
    video,
    className,
    active,
    paused,
  }: {
    video: Video;
    className?: string;
    active?: boolean;
    paused?: boolean;
  }) => (
    <div
      className={className}
      data-active={String(active)}
      data-paused={String(paused)}
      data-testid={`preview-${video.id}`}
      data-video-id={video.id}
    />
  ),
}));

function makeVideo(id: string, overrides: Partial<Video> = {}): Video {
  return {
    id,
    title: `Video ${id}`,
    tags: [],
    durationSeconds: 30,
    thumbnailUrl: `http://localhost/media/videos/${id}/thumbnail.jpg`,
    streamUrl: `http://localhost/media/videos/${id}/video.mp4`,
    shareUrl: `/video/${id}`,
    author: { id: 'u1', username: 'meuser', displayName: 'Me User' },
    createdAt: '2026-10-15T10:00:00Z',
    status: 'ready',
    viewsCount: 12,
    likesCount: 3,
    ...overrides,
  };
}

/** jsdom has no matchMedia; emulate a mouse-style primary pointer. */
function stubFinePointer(matches = true): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('hover: hover') ? matches : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

function renderGrid(videos: Video[]) {
  return render(
    <MemoryRouter>
      <VideoGrid videos={videos} />
    </MemoryRouter>,
  );
}

const firstVideo = makeVideo('v1');
const secondVideo = makeVideo('v2');

describe('VideoGrid', () => {
  beforeEach(() => {
    stubFinePointer();
  });

  it('renders each tile as an image thumbnail without any player or spinner', () => {
    const { container } = renderGrid([firstVideo, secondVideo]);

    const posters = Array.from(container.querySelectorAll('img.video-card__poster'));
    expect(posters).toHaveLength(2);
    expect(posters[0].getAttribute('src')).toBe(firstVideo.thumbnailUrl);
    expect(posters[1].getAttribute('src')).toBe(secondVideo.thumbnailUrl);

    expect(container.querySelectorAll('[data-testid^="preview-"]')).toHaveLength(0);
    expect(container.querySelectorAll('.animate-spin')).toHaveLength(0);
  });

  it('mounts exactly one muted in-tile preview on hover and releases it on leave', () => {
    const { container } = renderGrid([firstVideo, secondVideo]);
    const cards = Array.from(container.querySelectorAll('.video-card'));

    fireEvent.mouseEnter(cards[0]);
    let previews = Array.from(container.querySelectorAll<HTMLElement>('[data-testid^="preview-"]'));
    expect(previews).toHaveLength(1);
    expect(previews[0].getAttribute('data-video-id')).toBe('v1');
    expect(previews[0].getAttribute('data-active')).toBe('true');
    expect(previews[0].getAttribute('data-paused')).toBe('false');
    // The preview sits in the poster's box; the card suppresses its play badge.
    expect(previews[0].className).toContain('video-card__preview');
    expect(cards[0].className).toContain('video-card--previewing');

    // Leaving pauses/releases (the stub unmounts) and the poster stays visible.
    fireEvent.mouseLeave(cards[0]);
    expect(container.querySelectorAll('[data-testid^="preview-"]')).toHaveLength(0);
    expect(container.querySelectorAll('img.video-card__poster')).toHaveLength(2);

    // At most one tile holds a stream at any time.
    fireEvent.mouseEnter(cards[1]);
    previews = Array.from(container.querySelectorAll<HTMLElement>('[data-testid^="preview-"]'));
    expect(previews).toHaveLength(1);
    expect(previews[0].getAttribute('data-video-id')).toBe('v2');
  });

  it('does not preview on hover when the video has no stream yet', () => {
    const processing = makeVideo('v3', { streamUrl: '' });
    const { container } = renderGrid([processing]);

    fireEvent.mouseEnter(container.querySelector('.video-card')!);

    expect(container.querySelectorAll('[data-testid^="preview-"]')).toHaveLength(0);
  });

  it('falls back to a quiet gradient plane when the poster image errors', () => {
    const { container } = renderGrid([firstVideo]);

    fireEvent.error(container.querySelector('img.video-card__poster')!);

    expect(container.querySelector('img.video-card__poster')).toBeNull();
    expect(container.querySelector('.video-card__fallback')).toBeTruthy();
    expect(container.querySelectorAll('.animate-spin')).toHaveLength(0);
  });

  it('shows the fallback plane right away for videos without a thumbnail', () => {
    const { container } = renderGrid([makeVideo('v4', { thumbnailUrl: null })]);

    expect(container.querySelector('img.video-card__poster')).toBeNull();
    expect(container.querySelector('.video-card__fallback')).toBeTruthy();
    expect(container.querySelectorAll('.animate-spin')).toHaveLength(0);
  });

  it('stays poster-only on coarse pointers (no hover preview, tap navigates)', () => {
    vi.unstubAllGlobals();
    const { container } = renderGrid([firstVideo]);

    const card = container.querySelector<HTMLAnchorElement>('.video-card')!;
    fireEvent.mouseEnter(card);

    expect(container.querySelectorAll('[data-testid^="preview-"]')).toHaveLength(0);
    expect(card.getAttribute('href')).toBe('/video/v1');
  });
});

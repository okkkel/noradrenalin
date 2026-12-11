// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedPage } from './FeedPage';
import { useFeed } from '../hooks/useFeed';
import { videoApi } from '../api/videos';
import { resetPlaybackSettingsCache } from '../hooks/usePlaybackSettings';
import { settingsService } from '../../settings/api/settingsService';
import { emitPlaybackSettingsChanged } from '../../../core/playback/playbackSettings';
import type { Video } from '../../../core/types';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(() => {
  cleanup();
  resetPlaybackSettingsCache();
  delete (document as { visibilityState?: unknown }).visibilityState;
  vi.unstubAllGlobals();
});

// hls.js is mocked: jsdom has no MediaSource.
vi.mock('hls.js', () => ({
  default: class {
    static isSupported = () => false;
    static Events = { MANIFEST_PARSED: 'manifestParsed', ERROR: 'error' };
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
    on() {}
    destroy() {}
    loadSource() {}
    attachMedia() {}
    startLoad() {}
    recoverMediaError() {}
  },
}));

vi.mock('../hooks/useFeed', () => ({ useFeed: vi.fn() }));
vi.mock('../api/videos', () => ({ videoApi: { getStats: vi.fn() } }));
vi.mock('../../settings/api/settingsService', () => ({
  settingsService: { fetchSettings: vi.fn(), updateSettings: vi.fn() },
}));
vi.mock('../../../core/telemetry/useTelemetry', () => ({
  useTelemetry: () => ({
    trackView: vi.fn(),
    trackLike: vi.fn(),
    trackUnlike: vi.fn(),
    trackSkip: vi.fn(),
    trackWatchTime: vi.fn(),
  }),
}));
vi.mock('../../../core/ui/FollowButton', () => ({ FollowButton: () => null }));
vi.mock('../../comments/components/CommentsDrawer', () => ({ CommentsDrawer: () => null }));
vi.mock('../../interactions/api', () => ({
  interactionsApi: {
    like: vi.fn(),
    unlike: vi.fn(),
    dislike: vi.fn(),
    undislike: vi.fn(),
    share: vi.fn(),
  },
}));
vi.mock('../../interactions/api/saveApi', () => ({
  saveApi: { save: vi.fn(), unsave: vi.fn() },
}));

const feed = vi.mocked(useFeed);
const api = vi.mocked(videoApi);
const settings = vi.mocked(settingsService);

function makeVideo(id: string, overrides: Partial<Video> = {}): Video {
  return {
    id,
    title: `Video ${id}`,
    tags: [],
    durationSeconds: 30,
    thumbnailUrl: `http://localhost/media/videos/${id}/thumbnail.jpg`,
    streamUrl: `http://localhost/media/videos/${id}/video.mp4`,
    shareUrl: `/video/${id}`,
    author: { id: 'u1', username: 'lena', displayName: 'Lena' },
    createdAt: '2026-10-15T10:00:00Z',
    status: 'ready',
    likesCount: 4,
    commentCount: 7,
    shareCount: 2,
    ...overrides,
  };
}

const firstVideo = makeVideo('v1', {
  title: 'Sunset timelapse',
  tags: ['timelapse'],
  description: 'Golden hour over the city',
});
const secondVideo = makeVideo('v2', { title: 'City lights' });

function mockFeed(videos: Video[], currentIndex = 0): void {
  feed.mockReturnValue({
    videos,
    currentIndex,
    isLoading: false,
    isFetchingMore: false,
    error: null,
    hasMore: false,
    loadMore: vi.fn(),
    goToNext: vi.fn(),
    goToPrevious: vi.fn(),
    setCurrentIndex: vi.fn(),
    refresh: vi.fn(),
  });
}

function renderFeed(): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={['/for-you']}>
      <FeedPage />
    </MemoryRouter>,
  );
}

/** Media elements in DOM order. */
function mediaElements(container: HTMLElement): HTMLVideoElement[] {
  return Array.from(container.querySelectorAll('video'));
}

/**
 * jsdom never loads images; this stub reports fixed natural dimensions so the
 * thumbnail probe of `useVideoOrientation` resolves deterministically.
 */
function stubImageSize(width: number, height: number): void {
  class MockImage {
    naturalWidth = width;
    naturalHeight = height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', MockImage);
}

/** Reports a fine/hover-capable pointer (desktop) to matchMedia consumers. */
function stubFinePointer(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('pointer: fine'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

const autoplayOnSettings = {
  privateAccount: false,
  dmPolicy: 'everyone' as const,
  allowDownloads: true,
  notifyPush: true,
  notifyEmail: true,
  notifyMentions: true,
  autoplayMuted: true,
  autoplay: true,
  loop: true,
};

describe('FeedPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settings.fetchSettings.mockResolvedValue(autoplayOnSettings);
    mockFeed([firstVideo]);
    api.getStats.mockResolvedValue({
      viewCount: 10,
      likeCount: 4,
      dislikeCount: 1,
      shareCount: 2,
      commentCount: 7,
      myReaction: null,
      saved: false,
    });
  });

  it('renders the feed without its own tab header (tabs live in the TopBar)', () => {
    renderFeed();

    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('docks one snap item per video into the shared feed scroller', () => {
    mockFeed([firstVideo, secondVideo]);
    const { container } = renderFeed();

    const scroller = container.querySelector('[data-purpose="feed-scroll"]');
    expect(scroller).toBeTruthy();
    expect(container.querySelectorAll('.feed-item')).toHaveLength(2);
    expect(mediaElements(container)).toHaveLength(2);
  });

  it('presents a landscape video on a wide stage with the poster as blurred backdrop', async () => {
    stubImageSize(1920, 1080);
    const { container } = renderFeed();

    await waitFor(() => expect(container.querySelector('.feed-player--wide')).toBeTruthy());

    const backdrop = container.querySelector<HTMLImageElement>('.feed-backdrop');
    expect(backdrop?.getAttribute('src')).toBe(firstVideo.thumbnailUrl);

    // The player itself stays mounted (contain, full stage) and keeps its dock.
    expect(container.querySelector('.feed-player')).toBeTruthy();
  });

  it('keeps the 9:16 docking box for a portrait video — no wide stage, no backdrop', async () => {
    stubImageSize(1080, 1920);
    const { container } = renderFeed();

    // Flush the probe's microtask before judging the layout.
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('.feed-player')).toBeTruthy();
    expect(container.querySelector('.feed-player--wide')).toBeNull();
    expect(container.querySelector('.feed-backdrop')).toBeNull();
  });

  it('anchors the interaction rail inside the portrait video rectangle', async () => {
    stubImageSize(1080, 1920);
    const { container } = renderFeed();

    await act(async () => {
      await Promise.resolve();
    });

    const player = container.querySelector('.feed-player');
    expect(player).toBeTruthy();
    expect(container.querySelector('.feed-player--wide')).toBeNull();

    // The rail lives inside the 9:16 player box (not in a column beside the
    // stage, where it used to stick to the window edge).
    const rail = player?.querySelector('.feed-rail');
    expect(rail).toBeTruthy();
    expect(rail?.querySelector('[data-purpose="interaction-rail"]')).toBeTruthy();
    expect(container.querySelector('.feed-item')?.querySelector(':scope > .feed-rail')).toBeNull();

    // Portrait keeps the static CSS inset — no inline letterbox offset.
    expect((rail as HTMLElement).style.right).toBe('');
  });

  it('keeps the rail inside the wide stage for landscape videos', async () => {
    stubImageSize(1920, 1080);
    const { container } = renderFeed();

    await waitFor(() => expect(container.querySelector('.feed-player--wide')).toBeTruthy());

    const rail = container
      .querySelector('.feed-player--wide')
      ?.querySelector('.feed-rail');
    expect(rail).toBeTruthy();
    expect(rail?.querySelector('[data-purpose="interaction-rail"]')).toBeTruthy();

    // jsdom reports a zero-sized box, so the measured letterbox is zero and
    // the static CSS inset applies (no inline override).
    expect((rail as HTMLElement).style.right).toBe('');
  });

  it('labels a real 16:9 landscape video with a quiet format chip', async () => {
    stubImageSize(1920, 1080);
    const { container } = renderFeed();

    await waitFor(() => expect(container.querySelector('.feed-stage--wide')).toBeTruthy());
    await waitFor(() => expect(container.querySelector('.feed-format-pill')).toBeTruthy());

    const hint = container.querySelector('.feed-format-pill');
    expect(hint?.getAttribute('aria-hidden')).toBe('true');
    expect(hint?.textContent?.trim()).toBe('16:9');
  });

  it('hides the format chip for landscape videos that are not 16:9', async () => {
    stubImageSize(1024, 768);
    const { container } = renderFeed();

    await waitFor(() => expect(container.querySelector('.feed-stage--wide')).toBeTruthy());
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('.feed-format-pill')).toBeNull();
  });

  it('keeps a portrait video on the plain stage without any format chip', async () => {
    stubImageSize(1080, 1920);
    const { container } = renderFeed();

    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('.feed-stage')).toBeTruthy();
    expect(container.querySelector('.feed-stage--wide')).toBeNull();
    expect(container.querySelector('.feed-format-pill')).toBeNull();
  });

  it('shows the saves counter from the stats response', async () => {
    api.getStats.mockResolvedValue({
      viewCount: 10,
      likeCount: 4,
      dislikeCount: 1,
      shareCount: 2,
      commentCount: 7,
      savesCount: 3,
      myReaction: null,
      saved: false,
    });

    renderFeed();

    await waitFor(() => expect(screen.getByText('3')).toBeTruthy());
  });

  it('falls back to zero saves while the backend does not deliver savesCount', () => {
    renderFeed();

    // The default stats mock carries no savesCount (dev server may lag).
    const saveGroup = screen.getByRole('button', { name: 'Save video' }).closest('.rail__group');
    expect(saveGroup?.querySelector('.rail__count')?.textContent).toBe('0');
  });

  it('links the creator handle to the profile and shows the caption', () => {
    renderFeed();

    const handle = screen.getByRole('link', { name: '@lena' });
    expect(handle.getAttribute('href')).toBe('/profile/u1');
    expect(screen.getByText('Golden hour over the city')).toBeTruthy();
  });

  it('renders the interaction rail with save, share and the creator avatar', () => {
    renderFeed();

    expect(screen.getByRole('button', { name: 'Save video' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share video' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show comments' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open profile of lena' })).toBeTruthy();
  });

  it('mounts the share dialog only after the fallback path was opened', async () => {
    renderFeed();

    // No dialog without a share action.
    expect(screen.queryByRole('dialog', { name: 'Share video' })).toBeNull();

    await waitFor(() => expect(api.getStats).toHaveBeenCalledWith('v1'));
  });

  it('shows a skeleton instead of a full-page spinner while loading', () => {
    feed.mockReturnValue({
      videos: [],
      currentIndex: 0,
      isLoading: true,
      isFetchingMore: false,
      error: null,
      hasMore: true,
      loadMore: vi.fn(),
      goToNext: vi.fn(),
      goToPrevious: vi.fn(),
      setCurrentIndex: vi.fn(),
      refresh: vi.fn(),
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/for-you']}>
        <FeedPage />
      </MemoryRouter>,
    );

    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText('Loading feed…')).toBeNull();
  });

  it('streams the snapped clip on desktop without any hover — all other items keep their poster', async () => {
    stubFinePointer();
    mockFeed([firstVideo, secondVideo]);
    const { container } = renderFeed();

    const [active, inactive] = mediaElements(container);

    await waitFor(() => expect(active.src).toBe(firstVideo.streamUrl));
    expect(inactive.src).toBe('');
    expect(inactive.getAttribute('poster')).toBe(secondVideo.thumbnailUrl);

    // Exactly one item carries a source at any time.
    const withSource = mediaElements(container).filter((element) => element.src !== '');
    expect(withSource).toHaveLength(1);
  });

  it('activates the later snapped clip when the feed resumes on that index', async () => {
    stubFinePointer();
    mockFeed([firstVideo, secondVideo], 1);
    const { container } = renderFeed();

    const [first, second] = mediaElements(container);

    await waitFor(() => expect(second.src).toBe(secondVideo.streamUrl));
    expect(first.src).toBe('');
  });

  it('does not auto-play (and downloads nothing) when autoplay is off; the play button starts it', async () => {
    settings.fetchSettings.mockResolvedValue({ ...autoplayOnSettings, autoplay: false });
    const { container } = renderFeed();

    const video = mediaElements(container)[0];
    // The play affordance waits for the source, the source waits for the click.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play video' })).toBeTruthy());
    expect(video.src).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Play video' }));

    await waitFor(() => expect(video.src).toBe(firstVideo.streamUrl));
    expect(screen.getByRole('button', { name: 'Pause video' })).toBeTruthy();
  });

  it('toggles a manually started clip between play and pause without losing the source', async () => {
    settings.fetchSettings.mockResolvedValue({ ...autoplayOnSettings, autoplay: false });
    const { container } = renderFeed();
    const video = mediaElements(container)[0];

    await waitFor(() => expect(screen.getByRole('button', { name: 'Play video' })).toBeTruthy());
    expect(video.src).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Play video' }));
    await waitFor(() => expect(video.src).toBe(firstVideo.streamUrl));

    // Simulate the browser's play event: the clip has started and may keep a
    // freeze frame when paused.
    fireEvent.play(video);
    fireEvent.click(screen.getByRole('button', { name: 'Pause video' }));

    expect(screen.getByRole('button', { name: 'Play video' })).toBeTruthy();
    expect(video.src).toBe(firstVideo.streamUrl);

    fireEvent.click(screen.getByRole('button', { name: 'Play video' }));
    expect(screen.getByRole('button', { name: 'Pause video' })).toBeTruthy();
  });

  it('starts muted by default ("start muted" preference)', async () => {
    const { container } = renderFeed();
    const video = mediaElements(container)[0];

    await waitFor(() => expect(video.src).toBe(firstVideo.streamUrl));
    expect(video.muted).toBe(true);
  });

  it('honours an unmuted start preference', async () => {
    settings.fetchSettings.mockResolvedValue({ ...autoplayOnSettings, autoplayMuted: false });
    const { container } = renderFeed();
    const video = mediaElements(container)[0];

    await waitFor(() => expect(video.muted).toBe(false));
  });

  it('passes the loop preference to the media element', async () => {
    settings.fetchSettings.mockResolvedValue({ ...autoplayOnSettings, loop: false });
    const { container } = renderFeed();
    const video = mediaElements(container)[0];

    await waitFor(() => expect(video.loop).toBe(false));
  });

  it('pauses and releases every stream while the tab is hidden and resumes afterwards', async () => {
    const { container } = renderFeed();
    const video = mediaElements(container)[0];
    await waitFor(() => expect(video.src).toBe(firstVideo.streamUrl));

    act(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(video.src).toBe('');

    act(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(video.src).toBe(firstVideo.streamUrl));
  });

  it('applies playback settings pushed by the settings screen without a reload', async () => {
    settings.fetchSettings.mockResolvedValue({ ...autoplayOnSettings, autoplay: false });
    const { container } = renderFeed();
    const video = mediaElements(container)[0];

    await waitFor(() => expect(screen.getByRole('button', { name: 'Play video' })).toBeTruthy());
    expect(video.src).toBe('');

    act(() => {
      emitPlaybackSettingsChanged({ autoplay: true, autoplayMuted: true, loop: true });
    });

    await waitFor(() => expect(video.src).toBe(firstVideo.streamUrl));
  });

  it('steps through videos with the keyboard and toggles playback with space', async () => {
    settings.fetchSettings.mockResolvedValue({ ...autoplayOnSettings, autoplay: false });
    const { container } = renderFeed();
    const video = mediaElements(container)[0];
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play video' })).toBeTruthy());

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(feed.mock.results[0].value.goToNext).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'j' });
    expect(feed.mock.results[0].value.goToNext).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(feed.mock.results[0].value.goToPrevious).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: ' ' });
    await waitFor(() => expect(video.src).toBe(firstVideo.streamUrl));
  });

  it('settles the current index on the snapped item after scrolling', async () => {
    mockFeed([firstVideo, secondVideo]);
    const { container } = renderFeed();
    const scroller = container.querySelector<HTMLElement>('[data-purpose="feed-scroll"]');
    expect(scroller).toBeTruthy();
    const setCurrentIndex = feed.mock.results[0].value.setCurrentIndex;

    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 500 });

    // Mid-gesture (fractional) positions do not settle yet …
    scroller!.scrollTop = 250;
    fireEvent.scroll(scroller!);
    expect(setCurrentIndex).not.toHaveBeenCalled();

    // … the exact snap position does.
    scroller!.scrollTop = 500;
    fireEvent.scroll(scroller!);
    await waitFor(() => expect(setCurrentIndex).toHaveBeenCalledWith(1));
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedPage } from './FeedPage';
import { useFeed } from '../hooks/useFeed';
import { videoApi } from '../api/videos';
import type { Video } from '../../../core/types';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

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
vi.mock('../../../core/telemetry/useTelemetry', () => ({
  useTelemetry: () => ({
    trackView: vi.fn(),
    trackLike: vi.fn(),
    trackUnlike: vi.fn(),
    trackSkip: vi.fn(),
    trackWatchTime: vi.fn(),
  }),
}));
vi.mock('../../friends/components/FollowButton', () => ({ FollowButton: () => null }));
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
vi.mock('../../interactions/components/saveApi', () => ({
  saveApi: { save: vi.fn(), unsave: vi.fn() },
}));

const feed = vi.mocked(useFeed);
const api = vi.mocked(videoApi);

const video: Video = {
  id: 'v1',
  title: 'Sunset timelapse',
  description: 'Golden hour over the city',
  tags: ['timelapse'],
  durationSeconds: 30,
  thumbnailUrl: null,
  streamUrl: 'http://localhost/media/videos/v1/video.mp4',
  shareUrl: '/video/v1',
  author: { id: 'u1', username: 'lena', displayName: 'Lena' },
  createdAt: '2026-10-15T10:00:00Z',
  status: 'ready',
  likesCount: 4,
  commentCount: 7,
  shareCount: 2,
};

function renderFeed(): void {
  render(
    <MemoryRouter initialEntries={['/for-you']}>
      <FeedPage />
    </MemoryRouter>,
  );
}

describe('FeedPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    feed.mockReturnValue({
      videos: [video],
      currentIndex: 0,
      isLoading: false,
      isFetchingMore: false,
      error: null,
      hasMore: false,
      loadMore: vi.fn(),
      goToNext: vi.fn(),
      goToPrevious: vi.fn(),
      refresh: vi.fn(),
    });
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
});

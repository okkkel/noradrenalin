// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FeedVideoItem } from './FeedVideoItem';
import type { Video } from '../../../core/types';

afterEach(cleanup);

vi.mock('../../../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'me' } }),
}));

// Heavy playback pieces are irrelevant for the creator chip assertions.
vi.mock('../../../core/hls/VideoPlayer', () => ({ VideoPlayer: () => null }));

vi.mock('../../../core/utils/hooks/useVideoPlayer', () => ({
  useVideoPlayer: () => ({
    paused: true,
    currentTime: 0,
    duration: 0,
    setPaused: vi.fn(),
    setCurrentTime: vi.fn(),
    setDuration: vi.fn(),
  }),
}));

vi.mock('../api/videos', () => ({
  videoApi: { getStats: vi.fn().mockResolvedValue({ likeCount: 0, dislikeCount: 0, shareCount: 0, commentCount: 0, myReaction: null }) },
}));

vi.mock('../../interactions/components/InteractionRail', () => ({
  InteractionRail: () => null,
}));

const baseVideo: Video = {
  id: 'v1',
  title: 'Clip',
  description: null,
  tags: [],
  durationSeconds: 12,
  thumbnailUrl: null,
  streamUrl: 'http://localhost/media/videos/v1/video.mp4',
  shareUrl: '/video/v1',
  author: { id: 'other', username: 'other', displayName: 'Other User' },
  createdAt: '2026-10-16T10:00:00Z',
  status: 'ready',
  viewsCount: 1,
  likesCount: 0,
};

function renderItem(video: Video) {
  return render(
    <MemoryRouter>
      <FeedVideoItem
        active
        autoplay={false}
        index={0}
        isCurrent
        loop={false}
        muted
        settingsLoaded
        video={video}
        onOpenComments={vi.fn()}
        onPlaybackIntent={vi.fn()}
        onToggleMute={vi.fn()}
        registerToggle={vi.fn()}
      />
    </MemoryRouter>
  );
}

describe('FeedVideoItem creator chip', () => {
  it('renders the follow chip for another creator', () => {
    renderItem(baseVideo);

    expect(screen.getByRole('link', { name: '@other' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Follow Other User' })).toBeTruthy();
  });

  it('never renders a follow chip on the own video', () => {
    renderItem({ ...baseVideo, author: { id: 'me', username: 'me', displayName: 'Me User' } });

    expect(screen.getByRole('link', { name: '@me' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Follow/ })).toBeNull();
  });
});

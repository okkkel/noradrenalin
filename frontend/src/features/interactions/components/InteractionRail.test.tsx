// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InteractionRail } from './InteractionRail';
import type { InteractionStats } from './InteractionRail';
import { applyOptimisticReaction } from '../optimistic';
import { interactionsApi } from '../api';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

vi.mock('../api', () => ({
  interactionsApi: {
    like: vi.fn(),
    unlike: vi.fn(),
    dislike: vi.fn(),
    undislike: vi.fn(),
    share: vi.fn(),
  },
}));

const api = vi.mocked(interactionsApi);

const baseStats: InteractionStats = {
  likeCount: 4,
  dislikeCount: 1,
  shareCount: 8,
  commentCount: 7,
  myReaction: null,
};

describe('InteractionRail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rolls back the optimistic like when the server rejects', async () => {
    api.like.mockResolvedValue({
      ok: false,
      error: { code: '500', message: 'boom', statusCode: 500 },
    });

    render(<InteractionRail videoId="v1" stats={baseStats} onOpenComments={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: 'Like' }));

    // Optimistic update is visible before the server answers.
    expect(screen.getByText('5')).toBeTruthy();

    // Server error → rollback to the previous snapshot.
    await waitFor(() => expect(screen.getByText('4')).toBeTruthy());
    expect(api.like).toHaveBeenCalledWith('v1');
    expect(screen.getByRole('button', { name: 'Like' })).toBeTruthy();
  });

  it('applies the authoritative server snapshot after a successful like', async () => {
    api.like.mockResolvedValue({
      ok: true,
      data: { likeCount: 9, dislikeCount: 0, liked: true, disliked: false },
    });

    render(<InteractionRail videoId="v1" stats={baseStats} onOpenComments={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Like' }));

    await waitFor(() => expect(screen.getByText('9')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Unlike' })).toBeTruthy();
  });

  it('optimistically replaces a like with a dislike (exclusive reactions)', async () => {
    api.dislike.mockResolvedValue({
      ok: true,
      data: { likeCount: 3, dislikeCount: 2, liked: false, disliked: true },
    });

    render(
      <InteractionRail
        videoId="v1"
        stats={{ ...baseStats, likeCount: 4, dislikeCount: 1, myReaction: 'like' }}
        onOpenComments={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Dislike' }));

    // Optimistic: like decremented, dislike incremented, viewer flipped.
    await waitFor(() => expect(screen.getByText('3')).toBeTruthy());
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove dislike' })).toBeTruthy();
  });

  it('reports the resolved share URL to the parent', async () => {
    api.share.mockResolvedValue({
      ok: true,
      data: { shareCount: 3, shareUrl: 'https://app.example/video/v1' },
    });
    const onShareResolved = vi.fn();

    render(
      <InteractionRail
        videoId="v1"
        stats={baseStats}
        onOpenComments={() => {}}
        onShareResolved={onShareResolved}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Share video' }));

    await waitFor(() =>
      expect(onShareResolved).toHaveBeenCalledWith('https://app.example/video/v1'),
    );
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('keeps like and dislike mutually exclusive and clamps at zero', () => {
    const disliked = applyOptimisticReaction(
      { likeCount: 4, dislikeCount: 1, shareCount: 0, commentCount: 0, myReaction: 'like' },
      'dislike',
      true,
    );
    expect(disliked).toEqual({
      likeCount: 3,
      dislikeCount: 2,
      shareCount: 0,
      commentCount: 0,
      myReaction: 'dislike',
    });

    const undone = applyOptimisticReaction(disliked, 'dislike', false);
    expect(undone.dislikeCount).toBe(1);
    expect(undone.myReaction).toBeNull();

    const clamped = applyOptimisticReaction(
      { likeCount: 0, dislikeCount: 0, shareCount: 0, commentCount: 0, myReaction: 'like' },
      'like',
      false,
    );
    expect(clamped.likeCount).toBe(0);
  });
});

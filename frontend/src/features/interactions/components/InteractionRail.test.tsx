// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { InteractionRail } from './InteractionRail';
import type { InteractionRailProps, InteractionStats } from './InteractionRail';
import { applyOptimisticReaction } from '../optimistic';
import { interactionsApi } from '../api';
import { saveApi } from '../api/saveApi';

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

vi.mock('../api/saveApi', () => ({
  saveApi: {
    save: vi.fn(),
    unsave: vi.fn(),
  },
}));

const api = vi.mocked(interactionsApi);
const save = vi.mocked(saveApi);

const baseStats: InteractionStats = {
  likeCount: 4,
  dislikeCount: 1,
  shareCount: 8,
  commentCount: 7,
  myReaction: null,
};

/** The rail renders profile links, so every render needs a router. */
function renderRail(props: Partial<InteractionRailProps> = {}): ReturnType<typeof render> {
  const element: ReactElement = (
    <MemoryRouter>
      <InteractionRail
        videoId="v1"
        stats={baseStats}
        onOpenComments={() => {}}
        {...props}
      />
    </MemoryRouter>
  );
  return render(element);
}

/** Re-renders the rail with a fresh (authoritative) stats snapshot. */
function rerenderRail(view: ReturnType<typeof render>, stats: InteractionStats): void {
  view.rerender(
    <MemoryRouter>
      <InteractionRail videoId="v1" stats={stats} onOpenComments={() => {}} />
    </MemoryRouter>,
  );
}

describe('InteractionRail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rolls back the optimistic like when the server rejects', async () => {
    api.like.mockResolvedValue({
      ok: false,
      error: { code: '500', message: 'boom', statusCode: 500 },
    });

    renderRail();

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

    renderRail();
    fireEvent.click(screen.getByRole('button', { name: 'Like' }));

    await waitFor(() => expect(screen.getByText('9')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Unlike' })).toBeTruthy();
  });

  it('optimistically replaces a like with a dislike (exclusive reactions)', async () => {
    api.dislike.mockResolvedValue({
      ok: true,
      data: { likeCount: 3, dislikeCount: 2, liked: false, disliked: true },
    });

    renderRail({ stats: { ...baseStats, likeCount: 4, dislikeCount: 1, myReaction: 'like' } });

    fireEvent.click(screen.getByRole('button', { name: 'Dislike' }));

    // Optimistic: like decremented, dislike incremented, viewer flipped.
    await waitFor(() => expect(screen.getByText('3')).toBeTruthy());
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove dislike' })).toBeTruthy();
  });

  it('delegates sharing to the parent without persisting a share count', () => {
    const onShareResolved = vi.fn();

    renderRail({ shareUrl: '/video/v1', onShareResolved });

    fireEvent.click(screen.getByRole('button', { name: 'Share video' }));

    expect(onShareResolved).toHaveBeenCalledTimes(1);
    expect(onShareResolved).toHaveBeenCalledWith('/video/v1');
    // The POST moved to the share flow and must not fire on click.
    expect(api.share).not.toHaveBeenCalled();
  });

  it('toggles the save state optimistically and calls the save endpoint', async () => {
    save.save.mockResolvedValue({ ok: true, data: { saved: true } });

    renderRail();

    fireEvent.click(screen.getByRole('button', { name: 'Save video' }));

    // Optimistic: the button flips before the server answers.
    expect(screen.getByRole('button', { name: 'Remove from saved' })).toBeTruthy();

    await waitFor(() => expect(save.save).toHaveBeenCalledWith('v1'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Remove from saved' })).toBeTruthy(),
    );
    expect(save.unsave).not.toHaveBeenCalled();
  });

  it('rolls back the optimistic save when the server rejects', async () => {
    save.save.mockResolvedValue({
      ok: false,
      error: { code: '500', message: 'boom', statusCode: 500 },
    });

    renderRail();

    fireEvent.click(screen.getByRole('button', { name: 'Save video' }));
    expect(screen.getByRole('button', { name: 'Remove from saved' })).toBeTruthy();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save video' })).toBeTruthy());
  });

  it('unsaves when the stats snapshot says the video is saved', async () => {
    save.unsave.mockResolvedValue({ ok: true, data: { saved: false } });

    renderRail({ stats: { ...baseStats, saved: true } });

    fireEvent.click(screen.getByRole('button', { name: 'Remove from saved' }));

    await waitFor(() => expect(save.unsave).toHaveBeenCalledWith('v1'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save video' })).toBeTruthy());
  });

  it('shows the saves counter and updates it optimistically on save', async () => {
    save.save.mockResolvedValue({ ok: true, data: { saved: true } });

    renderRail({ stats: { ...baseStats, savesCount: 12 } });
    expect(screen.getByText('12')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Save video' }));

    // Optimistic like/share behaviour: the counter moves before the server answers.
    expect(screen.getByText('13')).toBeTruthy();

    await waitFor(() => expect(save.save).toHaveBeenCalledWith('v1'));
    // The response carried no savesCount → the optimistic value is kept.
    await waitFor(() => expect(screen.getByText('13')).toBeTruthy());
  });

  it('decrements the saves counter when unsaving and clamps at zero', async () => {
    save.unsave.mockResolvedValue({ ok: true, data: { saved: false } });

    renderRail({ stats: { ...baseStats, saved: true, savesCount: 1 } });

    fireEvent.click(screen.getByRole('button', { name: 'Remove from saved' }));

    await waitFor(() => expect(screen.getByText('0')).toBeTruthy());
    expect(save.unsave).toHaveBeenCalledWith('v1');
  });

  it('prefers the authoritative saves counter from the save response', async () => {
    save.save.mockResolvedValue({ ok: true, data: { saved: true, savesCount: 42 } });

    renderRail({ stats: { ...baseStats, savesCount: 4 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save video' }));

    await waitFor(() => expect(screen.getByText('42')).toBeTruthy());
  });

  it('rolls the saves counter back when the save request fails', async () => {
    save.save.mockResolvedValue({
      ok: false,
      error: { code: '500', message: 'boom', statusCode: 500 },
    });

    renderRail({ stats: { ...baseStats, savesCount: 30 } });
    fireEvent.click(screen.getByRole('button', { name: 'Save video' }));

    expect(screen.getByText('31')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('30')).toBeTruthy());
  });

  it('renders a zero saves counter until the backend delivers savesCount', () => {
    renderRail();

    // baseStats carries no savesCount — the rail must not depend on it.
    expect(screen.getByText('0')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save video' })).toBeTruthy();
  });

  it('syncs the saves counter from an updated parent snapshot', () => {
    const view = renderRail();
    expect(screen.getByText('0')).toBeTruthy();

    rerenderRail(view, { ...baseStats, savesCount: 5 });
    expect(screen.getByText('5')).toBeTruthy();
  });

  it('shows the creator avatar linked to the profile', () => {
    renderRail({
      author: { id: 'u1', username: 'lena', avatarUrl: null },
    });

    const link = screen.getByRole('link', { name: 'Open profile of lena' });
    expect(link.getAttribute('href')).toBe('/profile/u1');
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

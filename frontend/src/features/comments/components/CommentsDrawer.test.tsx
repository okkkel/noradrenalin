// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../../../core/auth/context/AuthContext';
import { CommentsDrawer } from './CommentsDrawer';
import { findMentionQuery } from '../mention';
import { commentsApi } from '../api';
import type { Comment } from '../types';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

vi.mock('../api', () => ({
  commentsApi: {
    list: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    like: vi.fn(),
    unlike: vi.fn(),
    presignImage: vi.fn(),
    uploadImage: vi.fn(),
    searchUsers: vi.fn(),
  },
}));

const api = vi.mocked(commentsApi);

const serverComment: Comment = {
  id: 'c1',
  videoId: 'v1',
  author: { id: 'u1', username: 'lena', displayName: 'Lena', avatarUrl: null },
  body: 'nice clip',
  imageUrl: null,
  likeCount: 0,
  liked: false,
  createdAt: '2026-10-15T10:00:00Z',
  parentId: null,
  repliesCount: 0,
};

function renderDrawer(props: Partial<{ videoId: string; open: boolean; commentCount: number }> = {}) {
  const onClose = vi.fn();
  render(
    <AuthProvider>
      <CommentsDrawer videoId="v1" open commentCount={0} onClose={onClose} {...props} />
    </AuthProvider>,
  );
  return { onClose };
}

describe('findMentionQuery', () => {
  it('detects an active mention token at the caret', () => {
    expect(findMentionQuery('hello @le', 9)).toEqual({ start: 6, query: 'le' });
    expect(findMentionQuery('@', 1)).toEqual({ start: 0, query: '' });
  });

  it('ignores e-mail-like text and completed mentions', () => {
    expect(findMentionQuery('mail@web.de', 11)).toBeNull();
    expect(findMentionQuery('hi @lena ', 9)).toBeNull();
    expect(findMentionQuery('no mention here', 5)).toBeNull();
  });
});

describe('CommentsDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.list.mockResolvedValue({ ok: true, data: { comments: [], nextCursor: null } });
  });

  it('rolls back an optimistic comment when the server rejects', async () => {
    api.create.mockResolvedValue({
      ok: false,
      error: {
        code: '400',
        message: JSON.stringify({ error: 'comment body must not be empty' }),
        statusCode: 400,
      },
    });

    renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalledWith('v1', { sort: 'new', limit: 20 }));

    fireEvent.change(screen.getByLabelText('Comment text'), { target: { value: 'hello world' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));

    // Optimistic placeholder is visible immediately…
    expect(screen.getByText('hello world', { selector: 'p' })).toBeTruthy();

    // …and removed again after the server error, with the message shown.
    await waitFor(() => expect(screen.queryByText('hello world', { selector: 'p' })).toBeNull());
    expect(screen.getByRole('alert').textContent).toContain('comment body must not be empty');
  });

  it('keeps the server comment after a successful post and updates the count', async () => {
    api.create.mockResolvedValue({
      ok: true,
      data: { comment: serverComment, commentCount: 1 },
    });

    renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('Comment text'), { target: { value: 'nice clip' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));

    await waitFor(() => expect(screen.getByText('Comments · 1')).toBeTruthy());
    expect(screen.getByText('nice clip')).toBeTruthy();
    expect(screen.getByText('Lena')).toBeTruthy();
  });

  it('allows posting an image-only comment', async () => {
    api.presignImage.mockResolvedValue({
      ok: true,
      data: { objectKey: 'k1', uploadUrl: 'https://upload.example/k1', expiresIn: 600 },
    });
    api.uploadImage.mockResolvedValue({ ok: true, data: undefined });
    api.create.mockResolvedValue({
      ok: true,
      data: { comment: { ...serverComment, body: '' }, commentCount: 1 },
    });

    renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    const file = new File(['binary'], 'pic.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Attach image', { selector: 'input' }), {
      target: { files: [file] },
    });

    // The post button enables without any text once an image is attached.
    const post = screen.getByRole('button', { name: 'Post comment' }) as HTMLButtonElement;
    expect(post.disabled).toBe(false);

    fireEvent.click(post);

    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith('v1', { body: '', imageObjectKey: 'k1' }),
    );
  });

  it('reloads the thread with the top sort when toggled', async () => {
    renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Sort by top' }));

    await waitFor(() => expect(api.list).toHaveBeenCalledWith('v1', { sort: 'top', limit: 20 }));
  });

  it('rolls back an optimistic comment like when the server rejects', async () => {
    api.list.mockResolvedValue({
      ok: true,
      data: { comments: [serverComment], nextCursor: null },
    });
    api.like.mockResolvedValue({
      ok: false,
      error: { code: '500', message: 'boom', statusCode: 500 },
    });

    renderDrawer();
    await waitFor(() => expect(screen.getByText('nice clip')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Like comment' }));
    expect(screen.getByRole('button', { name: 'Unlike comment' })).toBeTruthy();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Like comment' })).toBeTruthy());
  });

  it('renders nothing while closed', () => {
    renderDrawer({ open: false });
    expect(screen.queryByLabelText('Comments')).toBeNull();
    expect(api.list).not.toHaveBeenCalled();
  });
});

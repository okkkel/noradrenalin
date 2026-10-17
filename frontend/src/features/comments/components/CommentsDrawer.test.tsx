// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthProvider } from '../../../core/auth/context/AuthContext';
import { ToastHost, clearToasts } from '../../../core/ui';
import type { ApiResult } from '../../../core/types';
import { CommentsDrawer } from './CommentsDrawer';
import { findMentionQuery } from '../mention';
import { commentsApi } from '../api';
import { prepareCommentImage } from '../utils/commentImage';
import { putFile } from '../../../core/net/putFile';
import type { Comment, CreateCommentResponse, ImagePresignResponse } from '../types';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(() => {
  cleanup();
  clearToasts();
});

vi.mock('../api', () => ({
  commentsApi: {
    list: vi.fn(),
    create: vi.fn(),
    remove: vi.fn(),
    like: vi.fn(),
    unlike: vi.fn(),
    presignImage: vi.fn(),
    searchUsers: vi.fn(),
  },
}));

// The raw-body PUT now lives in the shared core helper.
vi.mock('../../../core/net/putFile', () => ({ putFile: vi.fn() }));

// Keep the i18n error mapping real, replace the canvas pipeline (jsdom has no
// encoder) with an identity step — the pipeline itself is unit-tested in
// `core/media` and `comments/utils`.
vi.mock('../utils/commentImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/commentImage')>();
  return { ...actual, prepareCommentImage: vi.fn() };
});

const api = vi.mocked(commentsApi);
const prepare = vi.mocked(prepareCommentImage);
const putFileMock = vi.mocked(putFile);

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

const presignResponse: ImagePresignResponse = {
  mode: 'local',
  uploadUrl: '/api/comment-images/local/k1.webp',
  key: 'k1',
  publicUrl: 'http://localhost:8000/media/comment-images/k1.webp',
};

/** jsdom has no object-URL store; stub deterministic `blob:` URLs. */
let objectUrlCounter = 0;
beforeEach(() => {
  vi.clearAllMocks();
  objectUrlCounter = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => `blob:preview-${++objectUrlCounter}`),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });

  prepare.mockImplementation(async (file: File) => file);
  api.list.mockResolvedValue({ ok: true, data: { comments: [], nextCursor: null } });
});

function renderDrawer(
  props: Partial<{ videoId: string; open: boolean; commentCount: number }> = {},
) {
  const onClose = vi.fn();
  const view = render(
    <AuthProvider>
      <CommentsDrawer videoId="v1" open commentCount={0} onClose={onClose} {...props} />
      <ToastHost />
    </AuthProvider>,
  );
  return { onClose, ...view };
}

/** Picks a file through the hidden composer input. */
function pickFile(name = 'pic.jpg', type = 'image/jpeg'): File {
  const file = new File(['binary'], name, { type });
  fireEvent.change(screen.getByLabelText('Attach image', { selector: 'input' }), {
    target: { files: [file] },
  });
  return file;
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
  it('renders nothing while closed', () => {
    renderDrawer({ open: false });
    expect(screen.queryByLabelText('Comments')).toBeNull();
    expect(api.list).not.toHaveBeenCalled();
  });

  it('renders as an overlay dialog with a click-away backdrop', async () => {
    const { container, onClose } = renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    // The panel itself is the dialog, anchored as a fixed overlay.
    const drawer = container.querySelector('.comments-drawer') as HTMLElement;
    expect(drawer).toBeTruthy();
    expect(drawer.getAttribute('role')).toBe('dialog');
    expect(drawer.getAttribute('aria-modal')).toBe('true');
    expect(drawer.getAttribute('data-state')).toBe('open');

    const backdrop = container.querySelector('.comments-backdrop');
    expect(backdrop).toBeTruthy();
    fireEvent.click(backdrop!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('plays the close transition and unmounts afterwards', async () => {
    const onClose = vi.fn();
    const tree = (open: boolean) => (
      <AuthProvider>
        <CommentsDrawer videoId="v1" open={open} commentCount={0} onClose={onClose} />
      </AuthProvider>
    );
    const view = render(tree(true));
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    view.rerender(tree(false));
    expect(document.querySelector('.comments-drawer')?.getAttribute('data-state')).toBe('closing');

    await waitFor(() => expect(document.querySelector('.comments-drawer')).toBeNull(), {
      timeout: 1500,
    });
    expect(document.querySelector('.comments-backdrop')).toBeNull();
  });

  it('shows skeleton rows while the first page loads', async () => {
    api.list.mockReturnValue(new Promise(() => {}));
    const { container } = renderDrawer();

    await waitFor(() => expect(container.querySelector('.comments-drawer__body .skeleton')).toBeTruthy());
  });

  it('shows the themed empty state when there are no comments', async () => {
    const { container } = renderDrawer();
    await waitFor(() => expect(container.querySelector('.comments-drawer__empty')).toBeTruthy());
    expect(screen.getByText('No comments yet — be the first!')).toBeTruthy();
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
    expect(api.create).toHaveBeenCalledWith('v1', { content: 'nice clip', imageUrl: undefined });
  });

  it('toasts and rolls back the optimistic comment when the server rejects', async () => {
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

    // …and removed again after the server error, with a toast.
    await waitFor(() => expect(screen.queryByText('hello world', { selector: 'p' })).toBeNull());
    expect(screen.getByRole('alert').textContent).toContain('comment body must not be empty');
  });

  it('lays out the composer with textarea, attach button and post action', async () => {
    const { container } = renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    const row = container.querySelector('.comments-composer__row');
    expect(row?.querySelector('textarea')).toBeTruthy();
    expect(row?.querySelector('input[type="file"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Attach image' })).toBeTruthy();

    const post = screen.getByRole('button', { name: 'Post comment' }) as HTMLButtonElement;
    expect(post.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Comment text'), { target: { value: 'hi' } });
    expect(post.disabled).toBe(false);

    fireEvent.change(screen.getByLabelText('Comment text'), { target: { value: '   ' } });
    expect(post.disabled).toBe(true);
  });

  it('previews the picked file and removes it again through the composer', async () => {
    const { container } = renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    pickFile('pic.jpg');

    const attachment = container.querySelector('.comments-composer__attachment');
    expect(attachment).toBeTruthy();
    expect(attachment?.querySelector('.comments-composer__thumb')?.getAttribute('src')).toBe(
      'blob:preview-1',
    );
    expect(screen.getByText('pic.jpg')).toBeTruthy();
    // Image attached: posting is allowed without any text.
    const post = screen.getByRole('button', { name: 'Post comment' }) as HTMLButtonElement;
    expect(post.disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));
    expect(container.querySelector('.comments-composer__attachment')).toBeNull();
    expect(post.disabled).toBe(true);
  });

  it('allows posting an image-only comment (empty content)', async () => {
    api.presignImage.mockResolvedValue({ ok: true, data: presignResponse });
    putFileMock.mockResolvedValue(undefined);
    api.create.mockResolvedValue({
      ok: true,
      data: { comment: { ...serverComment, body: '', imageUrl: presignResponse.publicUrl }, commentCount: 1 },
    });

    renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    const file = pickFile();

    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));

    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith('v1', {
        content: '',
        imageUrl: presignResponse.publicUrl,
      }),
    );
    expect(api.presignImage).toHaveBeenCalledWith({
      contentType: 'image/jpeg',
      fileSize: file.size,
    });
    expect(putFileMock).toHaveBeenCalledWith(
      presignResponse.uploadUrl,
      file,
      expect.any(Function),
    );
  });

  it('shows a local blob immediately and swaps to the server URL during upload', async () => {
    api.presignImage.mockResolvedValue({ ok: true, data: presignResponse });

    let releaseUpload!: () => void;
    putFileMock.mockReturnValue(
      new Promise<void>((resolve) => {
        releaseUpload = resolve;
      }),
    );
    let releaseCreate!: (result: ApiResult<CreateCommentResponse>) => void;
    api.create.mockImplementation(
      () =>
        new Promise<ApiResult<CreateCommentResponse>>((resolve) => {
          releaseCreate = resolve;
        }),
    );

    const { container } = renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    pickFile();

    // Composer preview is the local object URL of the picked file.
    expect(container.querySelector('.comments-composer__thumb')?.getAttribute('src')).toBe(
      'blob:preview-1',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));

    // The optimistic comment appears instantly with its own local blob and a
    // quiet loading state while the upload runs.
    await waitFor(() => expect(container.querySelector('[data-uploading="true"]')).toBeTruthy());
    const optimisticRow = container.querySelector(
      '[data-comment-id^="optimistic-"]',
    ) as HTMLElement;
    expect(optimisticRow.querySelector('.comments-row__image')?.getAttribute('src')).toBe(
      'blob:preview-2',
    );
    expect(optimisticRow.querySelector('.comments-row__image-pending')).toBeTruthy();

    // Upload done: the row swaps to the server URL while create is pending.
    releaseUpload();
    await waitFor(() =>
      expect(
        container.querySelector('[data-comment-id^="optimistic-"] .comments-row__image')?.getAttribute('src'),
      ).toBe(presignResponse.publicUrl),
    );
    expect(container.querySelector('[data-uploading="true"]')).toBeNull();

    // Create done: the authoritative server comment replaces the placeholder.
    releaseCreate({
      ok: true,
      data: {
        comment: { ...serverComment, imageUrl: presignResponse.publicUrl },
        commentCount: 1,
      },
    });
    await waitFor(() => expect(container.querySelector('[data-comment-id="c1"]')).toBeTruthy());
    expect(screen.getByText('Comments · 1')).toBeTruthy();
  });

  it('toasts and removes the optimistic comment when the attachment upload fails', async () => {
    api.presignImage.mockResolvedValue({ ok: true, data: presignResponse });
    putFileMock.mockRejectedValue(new Error('Upload failed'));

    const { container } = renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    pickFile();

    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Upload failed'));
    expect(container.querySelector('[data-comment-id^="optimistic-"]')).toBeNull();
    // The picked file stays attached so the user can retry.
    expect(screen.getByText('pic.jpg')).toBeTruthy();
    expect(api.create).not.toHaveBeenCalled();
  });

  it('renders the server image as a thumbnail without the pending state', async () => {
    api.list.mockResolvedValue({
      ok: true,
      data: {
        comments: [{ ...serverComment, imageUrl: 'http://localhost:8000/media/c1.webp' }],
        nextCursor: null,
      },
    });

    const { container } = renderDrawer();
    await waitFor(() => expect(screen.getByText('nice clip')).toBeTruthy());

    const img = container.querySelector('.comments-row__image') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('http://localhost:8000/media/c1.webp');
    expect(img.getAttribute('alt')).toBe('Comment attachment');
    expect(container.querySelector('.comments-row__image-pending')).toBeNull();
    expect(container.querySelector('[data-uploading]')).toBeNull();
  });

  it('renders text comments without any attachment element', async () => {
    api.list.mockResolvedValue({
      ok: true,
      data: { comments: [serverComment], nextCursor: null },
    });

    const { container } = renderDrawer();
    await waitFor(() => expect(screen.getByText('nice clip')).toBeTruthy());

    expect(container.querySelector('.comments-row__image-btn')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open attachment' })).toBeNull();
  });

  it('opens the attachment in the shared modal on click', async () => {
    const url = 'http://localhost:8000/media/c1.webp';
    api.list.mockResolvedValue({
      ok: true,
      data: { comments: [{ ...serverComment, imageUrl: url }], nextCursor: null },
    });

    renderDrawer();
    await waitFor(() => expect(screen.getByText('nice clip')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Open attachment' }));

    const dialog = await screen.findByRole('dialog', { name: 'Comment attachment' });
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe(url);
  });

  it('reloads the thread with the top sort when toggled', async () => {
    renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Sort by top' }));

    await waitFor(() => expect(api.list).toHaveBeenCalledWith('v1', { sort: 'top', limit: 20 }));
  });

  it('marks the active sort chip with aria-pressed', async () => {
    renderDrawer();
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    expect(screen.getByRole('button', { name: 'Sort by newest' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Sort by top' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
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
});

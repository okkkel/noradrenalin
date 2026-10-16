// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ShareMenu } from './ShareMenu';
import { interactionsApi } from '../../interactions/api';
import { fetchConversations, sendMessage } from '../../chat/api';
import type { ConversationDto } from '../../chat/types';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

vi.mock('../../interactions/api', () => ({
  interactionsApi: {
    share: vi.fn(),
  },
}));

vi.mock('../../chat/api', () => ({
  fetchConversations: vi.fn(),
  sendMessage: vi.fn(),
}));

const api = vi.mocked(interactionsApi);
const chatApi = { fetchConversations: vi.mocked(fetchConversations), sendMessage: vi.mocked(sendMessage) };

const URL = 'https://app.example/video/v1';

const conversation: ConversationDto = {
  id: 'c1',
  peer: { id: 'u2', username: 'max', displayName: 'Max', avatarUrl: null },
  lastMessage: null,
  unreadCount: 0,
};

const conversation2: ConversationDto = {
  id: 'c2',
  peer: { id: 'u3', username: 'lisa', displayName: 'Lisa', avatarUrl: null },
  lastMessage: null,
  unreadCount: 0,
};

/** Installs (or removes) a Web Share API stub. */
function setNavigatorShare(value: ((data: ShareData) => Promise<void>) | undefined): void {
  Object.defineProperty(navigator, 'share', { configurable: true, value, writable: true });
}

/** Installs a clipboard stub. */
function setClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
    writable: true,
  });
}

/** Clicks an external link without triggering jsdom's unimplemented navigation. */
function clickLink(label: string): void {
  const link = screen.getByText(label).closest('a');
  if (!link) throw new Error(`No link for ${label}`);
  link.addEventListener('click', (event) => event.preventDefault(), { once: true });
  fireEvent.click(link);
}

function renderMenu(props: Partial<Parameters<typeof ShareMenu>[0]> = {}): {
  onClose: ReturnType<typeof vi.fn>;
  onShared: ReturnType<typeof vi.fn>;
} {
  const onClose = vi.fn();
  const onShared = vi.fn();
  render(
    <ShareMenu
      videoId="v1"
      title="Clip"
      url={URL}
      onClose={onClose}
      onShared={onShared}
      {...props}
    />,
  );
  return { onClose, onShared };
}

describe('ShareMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setNavigatorShare(undefined);
    setClipboard(vi.fn().mockResolvedValue(undefined));
    api.share.mockResolvedValue({
      ok: true,
      data: { shareCount: 5, shareUrl: URL },
    });
    chatApi.fetchConversations.mockResolvedValue([]);
    chatApi.sendMessage.mockResolvedValue({
      id: 'm1',
      conversationId: 'c1',
      senderId: 'me',
      kind: 'video',
      body: null,
      video: null,
      createdAt: 0,
      receipt: { deliveredAt: null, readAt: null },
    });
  });

  afterEach(() => {
    setNavigatorShare(undefined);
    setClipboard(undefined as unknown as (text: string) => Promise<void>);
  });

  it('does not persist a share when the sheet is opened and closed', async () => {
    const { onClose, onShared } = renderMenu();

    expect(api.share).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close share menu' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(api.share).not.toHaveBeenCalled();
    expect(onShared).not.toHaveBeenCalled();
  });

  it('shows the full share URL', () => {
    renderMenu();
    expect(screen.getByText(URL)).toBeTruthy();
  });

  it('persists exactly one share when the link was copied', async () => {
    const { onShared } = renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /Copy link/ }));

    await waitFor(() => expect(api.share).toHaveBeenCalledTimes(1));
    expect(api.share).toHaveBeenCalledWith('v1');
    await waitFor(() => expect(onShared).toHaveBeenCalledWith(5));

    // A second copy in the same sheet does not double-count.
    fireEvent.click(screen.getByRole('button', { name: /Copied/ }));
    await waitFor(() => expect(screen.getByText('Link copied')).toBeTruthy());
    expect(api.share).toHaveBeenCalledTimes(1);
  });

  it('persists a share when the WhatsApp link is opened', async () => {
    renderMenu();

    clickLink('WhatsApp');

    await waitFor(() => expect(api.share).toHaveBeenCalledTimes(1));
  });

  it('persists a share when Telegram or Email is opened (once per sheet)', async () => {
    renderMenu();

    clickLink('Telegram');
    await waitFor(() => expect(api.share).toHaveBeenCalledTimes(1));

    clickLink('Email');
    expect(api.share).toHaveBeenCalledTimes(1);
  });

  it('does not persist a share when the clipboard write fails', async () => {
    setClipboard(vi.fn().mockRejectedValue(new Error('denied')));
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /Copy link/ }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Could not copy'));
    expect(api.share).not.toHaveBeenCalled();
  });

  it('persists a share when the native sheet resolved', async () => {
    setNavigatorShare(vi.fn().mockResolvedValue(undefined));
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /Native share/ }));

    await waitFor(() => expect(api.share).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('Shared')).toBeTruthy());
  });

  it('does not persist a share when the native sheet is cancelled', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    setNavigatorShare(vi.fn().mockRejectedValue(abort));
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /Native share/ }));

    // Give the rejection a beat to settle.
    await waitFor(() => expect(screen.getByText('Native share')).toBeTruthy());
    expect(api.share).not.toHaveBeenCalled();
  });

  it('sends the video to a chat and persists exactly one share', async () => {
    chatApi.fetchConversations.mockResolvedValue([conversation]);
    const { onShared } = renderMenu();

    const row = await screen.findByText('Max');
    fireEvent.click(row);

    await waitFor(() =>
      expect(chatApi.sendMessage).toHaveBeenCalledWith('c1', {
        kind: 'video',
        videoId: 'v1',
        body: 'Clip',
      }),
    );
    await waitFor(() => expect(api.share).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('Sent to Max')).toBeTruthy());
    await waitFor(() => expect(onShared).toHaveBeenCalledWith(5));
  });

  it('filters the conversation list by the search field', async () => {
    chatApi.fetchConversations.mockResolvedValue([conversation, conversation2]);
    renderMenu();

    await screen.findByText('Max');
    expect(screen.getByText('Lisa')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Search chats'), { target: { value: 'lisa' } });

    expect(screen.queryByText('Max')).toBeNull();
    expect(screen.getByText('Lisa')).toBeTruthy();
  });
});

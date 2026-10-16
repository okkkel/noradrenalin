// @vitest-environment jsdom
/**
 * Deep-link behaviour of the messages page: `/messages/:conversationId`
 * selects the conversation from the loaded list, falls back to
 * `getConversation(id)` for ids the list does not know yet, and shows a
 * notice (plus the list) for invalid ids.
 *
 * The page is rendered with the real `useChat` hook; only the REST layer, the
 * chat socket and the auth context are mocked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { fetchConversations, fetchMessages, getConversation } from '../features/chat/api';
import { MessagesPage } from './MessagesPage';

afterEach(cleanup);

vi.mock('../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'me', name: 'Me' } }),
}));

vi.mock('../core/net/ws', () => ({
  createReconnectingSocket: () => ({
    send: () => true,
    close: () => {},
    getStatus: () => 'open',
    outboxSize: () => 0,
  }),
}));

vi.mock('../features/chat/api', () => ({
  fetchConversations: vi.fn(),
  fetchMessages: vi.fn(),
  postMessage: vi.fn(),
  markDelivered: vi.fn(),
  markRead: vi.fn(),
  getConversation: vi.fn(),
  createConversation: vi.fn(),
  getUnreadCount: vi.fn(),
  sendMessage: vi.fn(),
  fetchMyVideos: vi.fn(),
}));

vi.mock('../features/friends/api/friends', () => ({
  socialApi: { fetchFriends: vi.fn() },
}));

const conversationsApi = vi.mocked(fetchConversations);
const messagesApi = vi.mocked(fetchMessages);
const conversationApi = vi.mocked(getConversation);

const conversation = {
  id: 'c9',
  peer: { id: 'u2', username: 'bob', displayName: 'Bob', avatarUrl: null },
  lastMessage: null,
  unreadCount: 1,
};

const incomingMessage = {
  id: 'm1',
  conversationId: 'c9',
  senderId: 'u2',
  kind: 'text',
  body: 'hello from the deep link',
  video: null,
  createdAt: Math.floor(Date.now() / 1000),
  receipt: { deliveredAt: null, readAt: null },
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/messages/c9']}>
      <Routes>
        <Route path="/messages" element={<MessagesPage />} />
        <Route path="/messages/:conversationId" element={<MessagesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MessagesPage deep links', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    messagesApi.mockResolvedValue({ messages: [], nextCursor: null });
  });

  it('opens a conversation that is already part of the loaded list', async () => {
    conversationsApi.mockResolvedValue([conversation]);

    renderPage();

    await waitFor(() => expect(messagesApi).toHaveBeenCalledWith('c9'));
    expect((await screen.findAllByText('Bob')).length).toBeGreaterThan(0);
  });

  it('fetches an unknown conversation id via getConversation before opening', async () => {
    conversationsApi.mockResolvedValue([]);
    conversationApi.mockResolvedValue(conversation);
    messagesApi.mockResolvedValue({ messages: [incomingMessage], nextCursor: null });

    renderPage();

    await waitFor(() => expect(conversationApi).toHaveBeenCalledWith('c9'));
    await waitFor(() => expect(messagesApi).toHaveBeenCalledWith('c9'));
    expect(await screen.findByText('hello from the deep link')).toBeTruthy();
  });

  it('shows a notice and falls back to the list for invalid ids', async () => {
    conversationsApi.mockResolvedValue([]);
    conversationApi.mockRejectedValue(new Error('Conversation not found'));

    renderPage();

    const notice = await screen.findByRole('alert');
    expect(notice.textContent).toBe('Conversation not found');
    expect(screen.getByText('Conversation not available')).toBeTruthy();
    expect(messagesApi).not.toHaveBeenCalled();
  });

  it('renders the thread message with its day separator', async () => {
    conversationsApi.mockResolvedValue([conversation]);
    messagesApi.mockResolvedValue({ messages: [incomingMessage], nextCursor: null });

    renderPage();

    expect(await screen.findByText('hello from the deep link')).toBeTruthy();
    expect(screen.getByText('TODAY')).toBeTruthy();
  });
});

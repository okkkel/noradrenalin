// @vitest-environment jsdom
/**
 * Deep-link behaviour of the messages page plus the wave-3 E2E envelope
 * cases: `/messages/:conversationId` selects the conversation from the loaded
 * list, falls back to `getConversation(id)` for ids the list does not know
 * yet, and shows a notice (plus the list) for invalid ids.
 *
 * The page is rendered with the real `useChat` hook; only the REST layer, the
 * chat socket and the auth context are mocked. Envelope tests use the real
 * crypto core (jsdom has WebCrypto but no IndexedDB, so identity tests inject
 * the key pair through the test seam).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { decryptEnvelope, encryptFor, generateIdentityKeyPair } from '../core/crypto/e2e';
import {
  encryptChatBody,
  resetE2EStateForTests,
  setIdentityForTests,
} from '../features/chat/e2e';
import { fetchConversations, fetchMessages, fetchUserPublicKey, getConversation } from '../features/chat/api';
import { UnreadProvider } from '../features/chat/UnreadProvider';
import { MessagesPage } from './MessagesPage';

afterEach(() => {
  cleanup();
  resetE2EStateForTests();
});

vi.mock('../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'me', name: 'Me' } }),
}));

/** Frames the page pushed through the reconnecting socket mock. */
const wsSent = vi.hoisted(() => [] as unknown[]);

vi.mock('../core/net/ws', () => ({
  createReconnectingSocket: () => ({
    send: (frame: unknown) => {
      wsSent.push(frame);
      return true;
    },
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
  fetchUserPublicKey: vi.fn(),
  publishMyPublicKey: vi.fn(),
}));

vi.mock('../features/friends/api/friends', () => ({
  socialApi: { fetchFriends: vi.fn() },
}));

const conversationsApi = vi.mocked(fetchConversations);
const messagesApi = vi.mocked(fetchMessages);
const conversationApi = vi.mocked(getConversation);
const publicKeyApi = vi.mocked(fetchUserPublicKey);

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
      <UnreadProvider>
        <Routes>
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/messages/:conversationId" element={<MessagesPage />} />
        </Routes>
      </UnreadProvider>
    </MemoryRouter>,
  );
}

function sentSendFrames(): { body?: string }[] {
  return wsSent.filter(
    (frame): frame is { body?: string } =>
      typeof frame === 'object' && frame !== null && (frame as { type?: string }).type === 'send',
  );
}

describe('MessagesPage deep links', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    messagesApi.mockResolvedValue({ messages: [], nextCursor: null });
    publicKeyApi.mockResolvedValue({ publicKey: null, alg: null, updatedAt: null });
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

describe('MessagesPage end-to-end encryption', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wsSent.length = 0;
    messagesApi.mockResolvedValue({ messages: [], nextCursor: null });
    publicKeyApi.mockResolvedValue({ publicKey: null, alg: null, updatedAt: null });
  });

  it('decrypts incoming envelopes with the local identity key', async () => {
    const me = await generateIdentityKeyPair();
    setIdentityForTests(me);
    conversationsApi.mockResolvedValue([conversation]);
    const body = await encryptFor(me.publicKeyRaw, 'top secret');
    messagesApi.mockResolvedValue({
      messages: [{ ...incomingMessage, id: 'm-e1', body }],
      nextCursor: null,
    });

    renderPage();

    expect(await screen.findByText('top secret')).toBeTruthy();
    expect(screen.getByLabelText('End-to-end encrypted')).toBeTruthy();
  });

  it('shows a locked placeholder when an envelope cannot be decrypted', async () => {
    conversationsApi.mockResolvedValue([conversation]);
    messagesApi.mockResolvedValue({
      messages: [{ ...incomingMessage, id: 'm-lock', body: 'enc:v1:AAAA:BBBB:CCCC' }],
      nextCursor: null,
    });

    renderPage();

    expect(
      await screen.findByText('Encrypted message (cannot be decrypted on this device)'),
    ).toBeTruthy();
  });

  it('recalls own sent envelopes from the local plaintext cache', async () => {
    conversationsApi.mockResolvedValue([conversation]);
    const peer = await generateIdentityKeyPair();
    publicKeyApi.mockResolvedValue({
      publicKey: peer.publicKeyRaw,
      alg: 'ecdh-p256',
      updatedAt: 1,
    });
    const envelope = await encryptChatBody('u2', 'my own words');
    messagesApi.mockResolvedValue({
      messages: [
        { ...incomingMessage, id: 'm-own', senderId: 'me', body: envelope as string },
      ],
      nextCursor: null,
    });

    renderPage();

    expect(await screen.findByText('my own words')).toBeTruthy();
    expect(screen.queryByText('Encrypted message (cannot be decrypted on this device)')).toBeNull();
  });

  it('warns in the composer and sends plaintext while the peer has no key', async () => {
    conversationsApi.mockResolvedValue([conversation]);

    renderPage();

    expect(
      await screen.findByText("Not encrypted yet — Bob hasn't enabled encryption."),
    ).toBeTruthy();

    fireEvent.change(await screen.findByLabelText('Message'), {
      target: { value: 'plain hello' },
    });
    fireEvent.click(screen.getByLabelText('Send message'));

    await waitFor(() => {
      expect(sentSendFrames()).toContainEqual(expect.objectContaining({ body: 'plain hello' }));
    });
  });

  it('sends an encrypted envelope when the peer has a published key', async () => {
    conversationsApi.mockResolvedValue([conversation]);
    const peer = await generateIdentityKeyPair();
    publicKeyApi.mockResolvedValue({
      publicKey: peer.publicKeyRaw,
      alg: 'ecdh-p256',
      updatedAt: 1,
    });

    renderPage();

    fireEvent.change(await screen.findByLabelText('Message'), {
      target: { value: 'secret hello' },
    });
    fireEvent.click(screen.getByLabelText('Send message'));

    await waitFor(() => {
      expect(sentSendFrames()).toHaveLength(1);
    });
    const [frame] = sentSendFrames();
    expect(frame.body).toMatch(/^enc:v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
    expect(await decryptEnvelope(peer.privateKey, frame.body as string)).toBe('secret hello');
    expect(screen.queryByText(/Not encrypted yet/)).toBeNull();
  });

  it('does not send when the recipient key cannot be verified', async () => {
    conversationsApi.mockResolvedValue([conversation]);
    publicKeyApi.mockRejectedValue(new Error('key service down'));

    renderPage();

    fireEvent.change(await screen.findByLabelText('Message'), {
      target: { value: 'do not leak' },
    });
    fireEvent.click(screen.getByLabelText('Send message'));

    expect(
      await screen.findByText(
        "Could not verify the recipient's encryption key — the message was not sent.",
      ),
    ).toBeTruthy();
    expect(sentSendFrames()).toHaveLength(0);
  });

  it('rejects messages above the character limit in the plaintext fallback', async () => {
    conversationsApi.mockResolvedValue([conversation]);

    renderPage();

    await screen.findByText("Not encrypted yet — Bob hasn't enabled encryption.");
    fireEvent.change(await screen.findByLabelText('Message'), {
      target: { value: 'a'.repeat(8193) },
    });
    fireEvent.click(screen.getByLabelText('Send message'));

    expect(await screen.findByText('Messages are limited to 8192 characters.')).toBeTruthy();
    expect(sentSendFrames()).toHaveLength(0);
  });
});

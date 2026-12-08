/**
 * Chat orchestration hook: conversations, active thread, WebSocket live updates
 * and REST fallbacks.
 *
 * - One reconnecting ticket-authenticated socket per mount
 *   (`/api/chat/ws-ticket` + `/api/chat/ws`), frames update the thread and the
 *   conversation list incrementally; the wave-2 additive `conversations-changed`
 *   frame triggers a list re-fetch.
 * - Incoming messages are acknowledged: `read` when their thread is open,
 *   `delivered` otherwise.
 * - Sending prefers the WebSocket; when it is down the REST fallback is used
 *   and failed attempts stay queued in the socket outbox.
 * - The aggregated unread total is emitted via `unreadEvents` so the sidebar
 *   badge follows live activity.
 */

import { useCallback, useEffect, useRef, useReducer } from 'react';

import { isEnvelope } from '../../core/crypto/e2e';
import { useTranslation } from '../../core/i18n';
import { logger } from '../../core/logger';
import {
  createReconnectingSocket,
  type ReconnectingSocket,
  type SocketStatus,
} from '../../core/net/ws';
import {
  fetchConversations,
  fetchMessages,
  markDelivered as restMarkDelivered,
  markRead as restMarkRead,
  postMessage,
} from './api';
import {
  decryptChatBody,
  ENCRYPTION_FAILED_MESSAGE,
  encryptChatBody,
  ensureIdentityPublished,
  fitsMessageLimit,
  getPeerPublicKey,
  MAX_MESSAGE_CHARS,
  PEER_KEY_UNKNOWN_MESSAGE,
  TOO_LONG_ENCRYPTED_MESSAGE,
} from './e2e';
import {
  applyFrameToConversations,
  applyFrameToThread,
  chatReducer,
  initialChatState,
  isServerFrame,
  markConversationRead,
  mergeOlderMessages,
  totalUnread,
  upsertMessage,
} from './chatState';
import { useUnread } from './unreadContext';
import type { ClientFrame, ConversationDto, MessageDto, MyVideo } from './types';

/** State and actions returned by {@link useChat}. */
export interface UseChatResult {
  conversations: ConversationDto[];
  conversationsLoading: boolean;
  conversationsError: string | null;
  refreshConversations: () => Promise<void>;
  /** Inserts a remotely fetched conversation (deep-link fallback). */
  adoptConversation: (conversation: ConversationDto) => void;
  activeConversationId: string | null;
  openConversation: (conversationId: string) => Promise<void>;
  closeConversation: () => void;
  messages: MessageDto[];
  messagesLoading: boolean;
  /** True while an older history page is being fetched (scroll-up). */
  loadingOlder: boolean;
  nextCursor: string | null;
  loadOlder: () => Promise<void>;
  sendText: (body: string) => Promise<void>;
  sendVideo: (video: MyVideo) => Promise<void>;
  socketStatus: SocketStatus;
  lastError: string | null;
  clearLastError: () => void;
  /**
   * Decrypted plaintext of `enc:v1:` message bodies keyed by message id
   * (`null` = locked on this device); plaintext bodies are not listed.
   */
  decryptedBodies: ReadonlyMap<string, string | null>;
  /**
   * Whether the active peer has a published encryption key: `true`/`false`
   * once known, `null` while unknown (no conversation open or lookup failed).
   */
  peerEncryptionAvailable: boolean | null;
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * Catalog keys of the frontend E2E errors thrown by `encryptChatBody` (their
 * messages are stable module constants, so mapping them is reliable and keeps
 * `e2e.ts` free of i18n concerns).
 */
const E2E_ERROR_KEYS: Record<string, string> = {
  [TOO_LONG_ENCRYPTED_MESSAGE]: 'chat.error.too_long_encrypted',
  [ENCRYPTION_FAILED_MESSAGE]: 'chat.error.encryption_failed',
  [PEER_KEY_UNKNOWN_MESSAGE]: 'chat.error.peer_key_unknown',
};

export function useChat(selfUserId: string): UseChatResult {
  const [state, dispatch] = useReducer(chatReducer, initialChatState());
  const { setUnreadTotal } = useUnread();

  const socketRef = useRef<ReconnectingSocket | null>(null);
  const activeRef = useRef<string | null>(null);
  const activePeerIdRef = useRef<string | null>(null);
  const selfIdRef = useRef(selfUserId);
  const openRequestRef = useRef(0);
  const frameHandlerRef = useRef<(frame: unknown) => void>(() => {});
  const conversationsRef = useRef<ConversationDto[]>([]);
  const messagesRef = useRef<MessageDto[]>([]);
  const decryptedBodiesRef = useRef<ReadonlyMap<string, string | null>>(new Map());
  const decryptingRef = useRef(new Set<string>());

  useEffect(() => {
    // Synced in an effect (not during render) so frame handling always sees
    // the latest user id without re-creating the socket.
    selfIdRef.current = selfUserId;
  }, [selfUserId]);

  useEffect(() => {
    // Synced in an effect so `openConversation`/`sendText` always resolve the
    // peer of the latest conversation list without re-creating callbacks.
    conversationsRef.current = state.conversations;
  }, [state.conversations]);

  useEffect(() => {
    messagesRef.current = state.messages;
  }, [state.messages]);

  useEffect(() => {
    decryptedBodiesRef.current = state.decryptedBodies;
  }, [state.decryptedBodies]);

  // Latest translator for UI copy (errors, hints); the ref keeps the socket
  // frame handler and the send callbacks stable across language switches.
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  /**
   * Localizes errors created by this app (the E2E helpers); messages coming
   * from the backend pass through unchanged (wave-4 limitation: backend copy
   * stays English until it carries stable codes).
   */
  const errorMessageOf = useCallback((error: unknown): string => {
    if (error instanceof Error && error.message) {
      const key = E2E_ERROR_KEYS[error.message];
      if (key) return tRef.current(key, { max: MAX_MESSAGE_CHARS });
      return error.message;
    }
    return tRef.current('chat.error.generic');
  }, []);

  // Wave 3: create the local E2E identity if needed and publish its public
  // key once per session (idempotent; failures degrade to plaintext chat).
  useEffect(() => {
    if (!selfUserId) return;
    void ensureIdentityPublished(selfUserId).catch((error) => {
      logger.warn('chat: E2E identity setup failed', error);
    });
  }, [selfUserId]);

  const socketSend = useCallback((frame: ClientFrame): boolean => {
    return socketRef.current?.send(frame) ?? false;
  }, []);

  const refreshConversations = useCallback(async () => {
    try {
      const list = await fetchConversations();
      conversationsRef.current = list;
      dispatch({ type: 'SET_CONVERSATIONS', payload: list });
      dispatch({ type: 'SET_CONVERSATIONS_ERROR', payload: null });
    } catch (error) {
      dispatch({ type: 'SET_CONVERSATIONS_ERROR', payload: errorMessageOf(error) });
    } finally {
      dispatch({ type: 'SET_CONVERSATIONS_LOADING', payload: false });
    }
  }, [errorMessageOf]);

  /**
   * Adds a conversation that was fetched directly (deep link to an id that is
   * not part of the locally loaded list). Never overwrites a known entry.
   */
  const adoptConversation = useCallback((conversation: ConversationDto) => {
    const previous = conversationsRef.current;
    if (previous.some((existing) => existing.id === conversation.id)) return;
    const next = [conversation, ...previous];
    conversationsRef.current = next;
    dispatch({ type: 'SET_CONVERSATIONS', payload: next });
  }, []);

  // Keep the sidebar NavBadge in sync with the aggregated unread count.
  useEffect(() => {
    setUnreadTotal(totalUnread(state.conversations));
  }, [state.conversations, setUnreadTotal]);

  // Frame handling uses a ref so the socket (created once) always sees the
  // latest state closures without being torn down on every render.
  const handleFrame = useCallback(
    (raw: unknown) => {
      if (!isServerFrame(raw)) {
        logger.warn('chat: unknown server frame', raw);
        return;
      }

      switch (raw.type) {
        case 'message': {
          const message = raw.message;
          if (message.conversationId === activeRef.current) {
            const nextMessages = applyFrameToThread(messagesRef.current, raw, nowSec());
            messagesRef.current = nextMessages;
            dispatch({ type: 'SET_MESSAGES', payload: nextMessages });
          }

          const previousConversations = conversationsRef.current;
          const known = previousConversations.some((c) => c.id === message.conversationId);
          if (!known) {
            // New conversation started by a peer — reload the list once.
            void refreshConversations();
          } else {
            const nextConversations = applyFrameToConversations(
              previousConversations,
              raw,
              selfIdRef.current,
              activeRef.current,
              nowSec(),
            );
            conversationsRef.current = nextConversations;
            dispatch({ type: 'SET_CONVERSATIONS', payload: nextConversations });
          }

          if (message.senderId !== selfIdRef.current) {
            const markRead = message.conversationId === activeRef.current;
            const frame: ClientFrame = markRead
              ? { type: 'read', messageId: message.id }
              : { type: 'delivered', messageId: message.id };
            if (!socketSend(frame)) {
              // REST fallback while the socket is down; the reconnect catch-up
              // re-delivers undelivered messages, so nothing is lost.
              const receipt = markRead ? restMarkRead(message.id) : restMarkDelivered(message.id);
              void receipt.catch((error) => {
                logger.warn('chat: delivery receipt failed', error);
              });
            }
          }
          break;
        }
        case 'receipt': {
          const nextMessages = applyFrameToThread(messagesRef.current, raw, nowSec());
          messagesRef.current = nextMessages;
          dispatch({ type: 'SET_MESSAGES', payload: nextMessages });

          const nextConversations = applyFrameToConversations(
            conversationsRef.current,
            raw,
            selfIdRef.current,
            activeRef.current,
            nowSec(),
          );
          conversationsRef.current = nextConversations;
          dispatch({ type: 'SET_CONVERSATIONS', payload: nextConversations });
          break;
        }
        case 'conversations-changed': {
          // Wave-2 additive hint: re-fetch the list instead of patching blindly
          // (new conversations and unread counts can both have changed).
          void refreshConversations();
          break;
        }
        case 'error': {
          logger.warn('chat: server error frame', raw.code, raw.message);
          dispatch({ type: 'SET_LAST_ERROR', payload: raw.message });
          break;
        }
        case 'pong':
          break;
      }
    },
    [refreshConversations, socketSend],
  );

  useEffect(() => {
    frameHandlerRef.current = handleFrame;
  }, [handleFrame]);

  useEffect(() => {
    // Deferred to a microtask so synchronous state updates inside
    // `refreshConversations` do not run directly inside the effect body.
    void Promise.resolve().then(() => refreshConversations());
  }, [refreshConversations]);

  useEffect(() => {
    const socket = createReconnectingSocket({
      ticketUrl: '/api/chat/ws-ticket',
      url: '/api/chat/ws',
      onFrame: (frame) => frameHandlerRef.current(frame),
      onStatusChange: (status) => dispatch({ type: 'SET_SOCKET_STATUS', payload: status }),
    });
    socketRef.current = socket;

    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, []);

  const openConversation = useCallback(
    async (conversationId: string) => {
      const requestId = openRequestRef.current + 1;
      openRequestRef.current = requestId;

      activeRef.current = conversationId;
      activePeerIdRef.current =
        conversationsRef.current.find((conversation) => conversation.id === conversationId)?.peer
          .id ?? null;
      dispatch({ type: 'SET_ACTIVE_ID', payload: conversationId });
      const readConversations = markConversationRead(conversationsRef.current, conversationId);
      conversationsRef.current = readConversations;
      dispatch({ type: 'MARK_CONVERSATION_READ', payload: conversationId });
      // ensure ref matches reducer output (markConversationRead is pure & idempotent)
      conversationsRef.current = readConversations;
      messagesRef.current = [];
      dispatch({ type: 'SET_MESSAGES', payload: [] });
      dispatch({ type: 'SET_NEXT_CURSOR', payload: null });
      dispatch({ type: 'SET_MESSAGES_LOADING', payload: true });
      dispatch({ type: 'SET_LAST_ERROR', payload: null });
      dispatch({ type: 'SET_PEER_ENCRYPTION', payload: null });

      // Wave 3: refresh the peer's key state for this thread (a key published
      // after the cache entry was created must be picked up on re-open).
      const peerId = activePeerIdRef.current;
      if (peerId) {
        void getPeerPublicKey(peerId, { refresh: true })
          .then((key) => {
            if (openRequestRef.current === requestId) dispatch({ type: 'SET_PEER_ENCRYPTION', payload: key !== null });
          })
          .catch((error) => {
            logger.warn('chat: peer public key lookup failed', error);
            if (openRequestRef.current === requestId) dispatch({ type: 'SET_PEER_ENCRYPTION', payload: null });
          });
      }

      try {
        const page = await fetchMessages(conversationId);
        if (openRequestRef.current !== requestId) return;
        messagesRef.current = page.messages;
        dispatch({ type: 'SET_MESSAGES', payload: page.messages });
        dispatch({ type: 'SET_NEXT_CURSOR', payload: page.nextCursor });

        // Mark unread incoming messages as read (WS preferred, REST fallback).
        for (const message of page.messages) {
          if (message.senderId === selfIdRef.current || message.receipt.readAt !== null) continue;
          if (!socketSend({ type: 'read', messageId: message.id })) {
            void restMarkRead(message.id).catch((error) => {
              logger.warn('chat: read receipt failed', error);
            });
          }
        }
      } catch (error) {
        if (openRequestRef.current !== requestId) return;
        dispatch({ type: 'SET_LAST_ERROR', payload: errorMessageOf(error) });
      } finally {
        if (openRequestRef.current === requestId) dispatch({ type: 'SET_MESSAGES_LOADING', payload: false });
      }
    },
    [socketSend, errorMessageOf],
  );

  const closeConversation = useCallback(() => {
    openRequestRef.current += 1;
    activeRef.current = null;
    activePeerIdRef.current = null;
    dispatch({ type: 'SET_ACTIVE_ID', payload: null });
    messagesRef.current = [];
    dispatch({ type: 'RESET_THREAD' });
    dispatch({ type: 'SET_NEXT_CURSOR', payload: null });
    dispatch({ type: 'SET_MESSAGES_LOADING', payload: false });
    dispatch({ type: 'SET_PEER_ENCRYPTION', payload: null });
  }, []);

  const loadOlder = useCallback(async () => {
    const conversationId = activeRef.current;
    if (!conversationId || !state.nextCursor || state.loadingOlder) return;
    dispatch({ type: 'SET_LOADING_OLDER', payload: true });
    try {
      const page = await fetchMessages(conversationId, state.nextCursor as string);
      if (activeRef.current !== conversationId) return;
      messagesRef.current = mergeOlderMessages(messagesRef.current, page.messages);
      dispatch({ type: 'APPEND_OLDER_MESSAGES', payload: page.messages });
      dispatch({ type: 'SET_NEXT_CURSOR', payload: page.nextCursor });
    } catch (error) {
      dispatch({ type: 'SET_LAST_ERROR', payload: errorMessageOf(error) });
    } finally {
      dispatch({ type: 'SET_LOADING_OLDER', payload: false });
    }
  }, [state.nextCursor, state.loadingOlder, errorMessageOf]);

  /**
   * Decrypts `enc:v1:` bodies (thread messages and conversation previews)
   * into {@link decryptedBodies}. Decryption is deterministic, so each id is
   * resolved once; in-flight ids are skipped on re-runs.
   */
  const runDecryption = useCallback(async (candidates: (MessageDto | null)[]) => {
    const targets: { id: string; body: string }[] = [];
    for (const message of candidates) {
      if (!message || !isEnvelope(message.body)) continue;
      if (decryptedBodiesRef.current.has(message.id) || decryptingRef.current.has(message.id)) {
        continue;
      }
      decryptingRef.current.add(message.id);
      targets.push({ id: message.id, body: message.body });
    }
    for (const target of targets) {
      const plaintext = await decryptChatBody(target.body).catch(() => null);
      decryptingRef.current.delete(target.id);
      const previous = decryptedBodiesRef.current;
      if (!previous.has(target.id)) {
        const next = new Map(previous);
        next.set(target.id, plaintext);
        decryptedBodiesRef.current = next;
        dispatch({ type: 'SET_DECRYPTED_BODIES', payload: next });
      }
    }
  }, []);

  useEffect(() => {
    // Deferred to a microtask so the async state updates do not run directly
    // inside the effect body.
    void Promise.resolve().then(() => runDecryption(state.messages));
  }, [state.messages, runDecryption]);

  useEffect(() => {
    void Promise.resolve().then(() =>
      runDecryption(state.conversations.map((conversation) => conversation.lastMessage)),
    );
  }, [state.conversations, runDecryption]);

  /** Sends via WebSocket when open, otherwise tries REST and queues on failure. */
  const dispatchSend = useCallback(
    async (frame: Extract<ClientFrame, { type: 'send' }>) => {
      if (socketRef.current?.getStatus() === 'open' && socketSend(frame)) {
        return;
      }

      try {
        const message = await postMessage(
          frame.conversationId,
          frame.kind,
          frame.body,
          frame.videoId,
        );
        if (frame.conversationId === activeRef.current) {
          const nextMessages = upsertMessage(messagesRef.current, message);
          messagesRef.current = nextMessages;
          dispatch({ type: 'UPSERT_MESSAGE', payload: message });
        }
        const nextConversations = applyFrameToConversations(
          conversationsRef.current,
          { type: 'message', message },
          selfIdRef.current,
          activeRef.current,
          nowSec(),
        );
        conversationsRef.current = nextConversations;
        dispatch({ type: 'SET_CONVERSATIONS', payload: nextConversations });
      } catch (error) {
        logger.warn('chat: REST fallback failed, queueing frame', error);
        socketSend(frame);
        dispatch({ type: 'SET_LAST_ERROR', payload: tRef.current('chat.error.queued') });
      }
    },
    [socketSend],
  );

  const sendText = useCallback(
    async (body: string) => {
      const conversationId = activeRef.current;
      const text = body.trim();
      if (!conversationId || !text) return;

      // Wave 3: encrypt for the peer when possible; never downgrade silently.
      const peerId = activePeerIdRef.current;
      if (!peerId) {
        // Without a known peer the recipient's key cannot be verified.
        dispatch({ type: 'SET_LAST_ERROR', payload: tRef.current('chat.error.recipient_key_missing') });
        return;
      }

      let outgoingBody: string;
      try {
        const envelope = await encryptChatBody(peerId, text);
        if (envelope === null) {
          // Peer has not enabled encryption: plaintext plus a composer hint.
          if (!fitsMessageLimit(text)) {
            dispatch({ type: 'SET_LAST_ERROR', payload: tRef.current('chat.error.too_long', { max: MAX_MESSAGE_CHARS }) });
            return;
          }
          dispatch({ type: 'SET_PEER_ENCRYPTION', payload: false });
          outgoingBody = text;
        } else {
          dispatch({ type: 'SET_PEER_ENCRYPTION', payload: true });
          outgoingBody = envelope;
        }
      } catch (error) {
        dispatch({ type: 'SET_LAST_ERROR', payload: errorMessageOf(error) });
        return;
      }

      await dispatchSend({ type: 'send', conversationId, kind: 'text', body: outgoingBody });
    },
    [dispatchSend, errorMessageOf],
  );

  const sendVideo = useCallback(
    async (video: MyVideo) => {
      const conversationId = activeRef.current;
      if (!conversationId) return;
      await dispatchSend({
        type: 'send',
        conversationId,
        kind: 'video',
        videoId: video.id,
      });
    },
    [dispatchSend],
  );

  const clearLastError = useCallback(() => dispatch({ type: 'SET_LAST_ERROR', payload: null }), []);

  // Re-mark loaded messages as read after a reconnect: messages already
  // delivered before the drop are not re-pushed by the catch-up.
  useEffect(() => {
    if (state.socketStatus !== 'open' || !state.activeConversationId) return;
    for (const message of state.messages) {
      if (message.senderId === selfIdRef.current || message.receipt.readAt !== null) continue;
      socketSend({ type: 'read', messageId: message.id });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.socketStatus, state.activeConversationId]);

  return {
    conversations: state.conversations,
    conversationsLoading: state.conversationsLoading,
    conversationsError: state.conversationsError,
    refreshConversations,
    adoptConversation,
    activeConversationId: state.activeConversationId,
    openConversation,
    closeConversation,
    messages: state.messages,
    messagesLoading: state.messagesLoading,
    loadingOlder: state.loadingOlder,
    nextCursor: state.nextCursor,
    loadOlder,
    sendText,
    sendVideo,
    socketStatus: state.socketStatus,
    lastError: state.lastError,
    clearLastError,
    decryptedBodies: state.decryptedBodies,
    peerEncryptionAvailable: state.peerEncryptionAvailable,
  };
}

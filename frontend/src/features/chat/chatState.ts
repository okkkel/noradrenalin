/**
 * Pure chat state reducers (unit-tested, no React/DOM).
 *
 * All list states use the backend ordering: `messages` ascending (oldest
 * first), `conversations` by last activity. Reducers are incremental so both
 * REST pages and WebSocket frames feed the same state.
 */

import type {
  ConversationDto,
  MessageDto,
  ServerFrame,
  ReceiptStatus,
} from './types';
import type { SocketStatus } from '../../core/net/ws';

/** Receipt check-mark state of one of the user's own messages. */
export type ReceiptTicks = 'sent' | 'delivered' | 'read';

/** Check-mark state for own messages (`null` for incoming messages). */
export function receiptTicks(message: MessageDto, selfUserId: string): ReceiptTicks | null {
  if (message.senderId !== selfUserId) return null;
  if (message.receipt.readAt !== null) return 'read';
  if (message.receipt.deliveredAt !== null) return 'delivered';
  return 'sent';
}

/** Type guard for server frames received over the WebSocket. */
export function isServerFrame(value: unknown): value is ServerFrame {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return (
    type === 'message' ||
    type === 'receipt' ||
    type === 'conversations-changed' ||
    type === 'pong' ||
    type === 'error'
  );
}

function withReceipt(message: MessageDto, status: ReceiptStatus, at: number): MessageDto {
  const deliveredAt =
    message.receipt.deliveredAt ?? (status === 'delivered' || status === 'read' ? at : null);
  const readAt = message.receipt.readAt ?? (status === 'read' ? at : null);
  return { ...message, receipt: { deliveredAt, readAt } };
}

/** Inserts or replaces a message, keeping ascending `(createdAt, id)` order. */
export function upsertMessage(messages: MessageDto[], message: MessageDto): MessageDto[] {
  const index = messages.findIndex((existing) => existing.id === message.id);
  const next =
    index === -1
      ? [...messages, message]
      : messages.map((existing) => (existing.id === message.id ? message : existing));

  return next.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/**
 * Applies a server frame to the active thread.
 *
 * `receipt` frames only touch the matching message; `message` frames are
 * de-duplicated by id (the sender receives own messages as echo, catch-up
 * frames may repeat one already loaded via REST).
 */
export function applyFrameToThread(
  messages: MessageDto[],
  frame: ServerFrame,
  nowSec: number,
): MessageDto[] {
  switch (frame.type) {
    case 'message':
      return upsertMessage(messages, frame.message);
    case 'receipt':
      return messages.map((message) =>
        message.id === frame.messageId ? withReceipt(message, frame.status, nowSec) : message,
      );
    default:
      return messages;
  }
}

/** Merges an older REST page in front of the thread (de-duplicated, ordered). */
export function mergeOlderMessages(
  existing: MessageDto[],
  older: MessageDto[],
): MessageDto[] {
  const known = new Set(existing.map((message) => message.id));
  const fresh = older.filter((message) => !known.has(message.id));
  return [...fresh, ...existing].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
}

/**
 * Applies a server frame to the conversation list.
 *
 * Incoming messages bump `lastMessage` and `unreadCount` (unless the
 * conversation is currently open — the page marks those read immediately);
 * `receipt` frames only refresh the last message preview when it matches.
 */
export function applyFrameToConversations(
  conversations: ConversationDto[],
  frame: ServerFrame,
  selfUserId: string,
  activeConversationId: string | null,
  nowSec: number,
): ConversationDto[] {
  if (frame.type === 'message') {
    const message = frame.message;
    return conversations.map((conversation) => {
      if (conversation.id !== message.conversationId) return conversation;

      const lastMessage =
        conversation.lastMessage === null || message.createdAt >= conversation.lastMessage.createdAt
          ? message
          : conversation.lastMessage;

      const incrementsUnread =
        message.senderId !== selfUserId && message.conversationId !== activeConversationId;

      return {
        ...conversation,
        lastMessage,
        unreadCount: incrementsUnread ? conversation.unreadCount + 1 : conversation.unreadCount,
      };
    });
  }

  if (frame.type === 'receipt') {
    return conversations.map((conversation) => {
      if (conversation.lastMessage?.id !== frame.messageId) return conversation;
      return {
        ...conversation,
        lastMessage: withReceipt(conversation.lastMessage, frame.status, nowSec),
      };
    });
  }

  return conversations;
}

/** Marks a conversation as fully read (opening a thread clears its badge). */
export function markConversationRead(
  conversations: ConversationDto[],
  conversationId: string,
): ConversationDto[] {
  return conversations.map((conversation) =>
    conversation.id === conversationId && conversation.unreadCount !== 0
      ? { ...conversation, unreadCount: 0 }
      : conversation,
  );
}

/** Total unread count across all conversations (sidebar badge). */
export function totalUnread(conversations: ConversationDto[]): number {
  return conversations.reduce((sum, conversation) => sum + conversation.unreadCount, 0);
}

/**
 * Consolidated chat state slice (conversations + active thread + all UI flags).
 *
 * All chat state lives here so it can be updated through the reducer; side
 * effects (network, crypto, timers) stay in the hook. Reducer is pure and
 * React-free so it can be unit-tested in isolation.
 */
export interface ChatState {
  conversations: ConversationDto[];
  conversationsLoading: boolean;
  conversationsError: string | null;
  activeConversationId: string | null;
  messages: MessageDto[];
  messagesLoading: boolean;
  loadingOlder: boolean;
  nextCursor: string | null;
  socketStatus: SocketStatus;
  lastError: string | null;
  decryptedBodies: ReadonlyMap<string, string | null>;
  peerEncryptionAvailable: boolean | null;
}

export type ChatAction =
  | { type: 'SET_CONVERSATIONS'; payload: ConversationDto[] | { conversations: ConversationDto[] } }
  | { type: 'SET_CONVERSATIONS_LOADING'; payload: boolean }
  | { type: 'SET_ACTIVE_ID'; payload: string | null }
  | { type: 'SET_MESSAGES'; payload: MessageDto[] | { messages: MessageDto[] } }
  | { type: 'APPEND_OLDER_MESSAGES'; payload: MessageDto[] | { messages: MessageDto[] } | { older: MessageDto[] } }
  | { type: 'UPSERT_MESSAGE'; payload: MessageDto }
  | { type: 'MARK_CONVERSATION_READ'; payload: string | { conversationId?: string; id?: string } }
  | { type: 'RESET_THREAD' }
  | { type: 'SET_MESSAGES_LOADING'; payload: boolean | { messagesLoading: boolean } }
  | { type: 'SET_LOADING_OLDER'; payload: boolean | { loadingOlder: boolean } }
  | { type: 'SET_NEXT_CURSOR'; payload: string | null | { nextCursor: string | null } }
  | { type: 'SET_SOCKET_STATUS'; payload: SocketStatus | { socketStatus: SocketStatus } }
  | { type: 'SET_LAST_ERROR'; payload: string | null | { lastError: string | null } }
  | { type: 'SET_DECRYPTED_BODIES'; payload: ReadonlyMap<string, string | null> | { decryptedBodies: ReadonlyMap<string, string | null> } }
  | { type: 'SET_PEER_ENCRYPTION'; payload: boolean | null | { peerEncryptionAvailable: boolean | null } }
  | { type: 'SET_CONVERSATIONS_ERROR'; payload: string | null | { conversationsError: string | null } };

export function initialChatState(initial?: Partial<ChatState>): ChatState {
  return {
    conversations: initial?.conversations ?? [],
    conversationsLoading: initial?.conversationsLoading ?? true,
    conversationsError: initial?.conversationsError ?? null,
    activeConversationId: initial?.activeConversationId ?? null,
    messages: initial?.messages ?? [],
    messagesLoading: initial?.messagesLoading ?? false,
    loadingOlder: initial?.loadingOlder ?? false,
    nextCursor: initial?.nextCursor ?? null,
    socketStatus: initial?.socketStatus ?? 'connecting',
    lastError: initial?.lastError ?? null,
    decryptedBodies: initial?.decryptedBodies ?? new Map(),
    peerEncryptionAvailable: initial?.peerEncryptionAvailable ?? null,
  };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'SET_CONVERSATIONS': {
      const payload = action.payload as ConversationDto[] | { conversations: ConversationDto[] };
      const conversations = Array.isArray(payload) ? payload : payload.conversations;
      return { ...state, conversations };
    }
    case 'SET_CONVERSATIONS_LOADING':
      return { ...state, conversationsLoading: action.payload };
    case 'SET_ACTIVE_ID':
      return { ...state, activeConversationId: action.payload };
    case 'SET_MESSAGES': {
      const payload = action.payload as MessageDto[] | { messages: MessageDto[] };
      const messages = Array.isArray(payload) ? payload : payload.messages;
      return { ...state, messages };
    }
    case 'APPEND_OLDER_MESSAGES': {
      const payload = action.payload as MessageDto[] | { messages: MessageDto[] } | { older: MessageDto[] };
      const older = Array.isArray(payload)
        ? payload
        : 'messages' in payload
          ? payload.messages
          : payload.older;
      return { ...state, messages: mergeOlderMessages(state.messages, older ?? []) };
    }
    case 'UPSERT_MESSAGE':
      return { ...state, messages: upsertMessage(state.messages, action.payload) };
    case 'MARK_CONVERSATION_READ': {
      const payload = action.payload as string | { conversationId?: string; id?: string };
      const id = typeof payload === 'string' ? payload : payload.conversationId ?? payload.id ?? null;
      if (!id) return state;
      return { ...state, conversations: markConversationRead(state.conversations, id) };
    }
    case 'RESET_THREAD':
      return { ...state, messages: [] };
    case 'SET_MESSAGES_LOADING': {
      const payload = action.payload as boolean | { messagesLoading: boolean };
      const messagesLoading = typeof payload === 'boolean' ? payload : payload.messagesLoading;
      return { ...state, messagesLoading };
    }
    case 'SET_LOADING_OLDER': {
      const payload = action.payload as boolean | { loadingOlder: boolean };
      const loadingOlder = typeof payload === 'boolean' ? payload : payload.loadingOlder;
      return { ...state, loadingOlder };
    }
    case 'SET_NEXT_CURSOR': {
      const payload = action.payload as string | null | { nextCursor: string | null };
      const nextCursor =
        payload !== null && typeof payload === 'object' && 'nextCursor' in payload
          ? payload.nextCursor
          : (payload as string | null);
      return { ...state, nextCursor };
    }
    case 'SET_SOCKET_STATUS': {
      const payload = action.payload as SocketStatus | { socketStatus: SocketStatus };
      const socketStatus =
        typeof payload === 'object' && payload !== null && 'socketStatus' in payload
          ? payload.socketStatus
          : (payload as SocketStatus);
      return { ...state, socketStatus };
    }
    case 'SET_LAST_ERROR': {
      const payload = action.payload as string | null | { lastError: string | null };
      const lastError =
        payload !== null && typeof payload === 'object' && 'lastError' in payload
          ? payload.lastError
          : (payload as string | null);
      return { ...state, lastError };
    }
    case 'SET_DECRYPTED_BODIES': {
      const payload = action.payload as
        | ReadonlyMap<string, string | null>
        | { decryptedBodies: ReadonlyMap<string, string | null> };
      const decryptedBodies =
        payload instanceof Map
          ? payload
          : (payload as { decryptedBodies: ReadonlyMap<string, string | null> }).decryptedBodies;
      return { ...state, decryptedBodies };
    }
    case 'SET_PEER_ENCRYPTION': {
      const payload = action.payload as boolean | null | { peerEncryptionAvailable: boolean | null };
      const peerEncryptionAvailable =
        payload !== null && typeof payload === 'object' && 'peerEncryptionAvailable' in payload
          ? payload.peerEncryptionAvailable
          : (payload as boolean | null);
      return { ...state, peerEncryptionAvailable };
    }
    case 'SET_CONVERSATIONS_ERROR': {
      const payload = action.payload as string | null | { conversationsError: string | null };
      const conversationsError =
        payload !== null && typeof payload === 'object' && 'conversationsError' in payload
          ? payload.conversationsError
          : (payload as string | null);
      return { ...state, conversationsError };
    }
    default:
      return state;
  }
}

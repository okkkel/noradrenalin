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

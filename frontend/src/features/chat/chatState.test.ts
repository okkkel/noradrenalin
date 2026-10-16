/**
 * Unit tests for the pure chat reducers (no React/DOM).
 */

import { describe, expect, it } from 'vitest';

import {
  applyFrameToConversations,
  applyFrameToThread,
  isServerFrame,
  markConversationRead,
  mergeOlderMessages,
  receiptTicks,
  totalUnread,
  upsertMessage,
} from './chatState';
import type { ConversationDto, MessageDto } from './types';

function message(partial: Partial<MessageDto> = {}): MessageDto {
  return {
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'text',
    body: 'hello',
    video: null,
    createdAt: 100,
    receipt: { deliveredAt: null, readAt: null },
    ...partial,
  };
}

function conversation(partial: Partial<ConversationDto> = {}): ConversationDto {
  return {
    id: 'c1',
    peer: { id: 'u2', username: 'bob', displayName: 'Bob', avatarUrl: null },
    lastMessage: null,
    unreadCount: 0,
    ...partial,
  };
}

describe('receiptTicks', () => {
  it('returns null for incoming messages', () => {
    expect(receiptTicks(message({ senderId: 'u2' }), 'u1')).toBeNull();
  });

  it('maps own message receipts to sent → delivered → read', () => {
    expect(receiptTicks(message(), 'u1')).toBe('sent');
    expect(
      receiptTicks(message({ receipt: { deliveredAt: 5, readAt: null } }), 'u1'),
    ).toBe('delivered');
    expect(
      receiptTicks(message({ receipt: { deliveredAt: 5, readAt: 9 } }), 'u1'),
    ).toBe('read');
  });
});

describe('isServerFrame', () => {
  it('accepts the frozen server frame types plus the wave-2 list hint', () => {
    expect(isServerFrame({ type: 'message', message: message() })).toBe(true);
    expect(isServerFrame({ type: 'receipt', messageId: 'm1', userId: 'u2', status: 'read' })).toBe(true);
    expect(isServerFrame({ type: 'conversations-changed' })).toBe(true);
    expect(isServerFrame({ type: 'pong' })).toBe(true);
    expect(isServerFrame({ type: 'error', code: 'bad', message: 'nope' })).toBe(true);
  });

  it('rejects non-objects and client frames', () => {
    expect(isServerFrame(null)).toBe(false);
    expect(isServerFrame('message')).toBe(false);
    expect(isServerFrame({})).toBe(false);
    expect(isServerFrame({ type: 'send' })).toBe(false);
  });
});

describe('upsertMessage', () => {
  it('inserts in ascending (createdAt, id) order', () => {
    const later = message({ id: 'b', createdAt: 200 });
    const earlier = message({ id: 'a', createdAt: 100 });
    expect(upsertMessage([later], earlier).map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('replaces an existing message by id', () => {
    const original = message({ id: 'a', createdAt: 100, body: 'old' });
    const updated = message({ id: 'a', createdAt: 100, body: 'new' });
    const result = upsertMessage([original], updated);
    expect(result).toHaveLength(1);
    expect(result[0].body).toBe('new');
  });
});

describe('applyFrameToThread', () => {
  it('inserts message frames and de-duplicates repeated ids', () => {
    const first = message({ id: 'a', createdAt: 100 });
    const second = message({ id: 'b', createdAt: 200 });
    let thread = applyFrameToThread([], { type: 'message', message: first }, 1);
    thread = applyFrameToThread(thread, { type: 'message', message: second }, 1);
    thread = applyFrameToThread(thread, { type: 'message', message: first }, 1);
    expect(thread.map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('applies receipt frames only to the matching message', () => {
    const own = message({ id: 'a' });
    const other = message({ id: 'b' });

    const delivered = applyFrameToThread(
      [own, other],
      { type: 'receipt', messageId: 'a', userId: 'u2', status: 'delivered' },
      500,
    );
    expect(delivered[0].receipt).toEqual({ deliveredAt: 500, readAt: null });
    expect(delivered[1].receipt).toEqual({ deliveredAt: null, readAt: null });

    const read = applyFrameToThread(
      delivered,
      { type: 'receipt', messageId: 'a', userId: 'u2', status: 'read' },
      800,
    );
    expect(read[0].receipt).toEqual({ deliveredAt: 500, readAt: 800 });
  });

  it('keeps the thread untouched for pong/error frames', () => {
    const thread = [message()];
    expect(applyFrameToThread(thread, { type: 'pong' }, 1)).toBe(thread);
  });
});

describe('mergeOlderMessages', () => {
  it('prepends older pages without duplicates and keeps ordering', () => {
    const existing = [message({ id: 'c', createdAt: 300 })];
    const older = [
      message({ id: 'a', createdAt: 100 }),
      message({ id: 'c', createdAt: 300 }),
      message({ id: 'b', createdAt: 200 }),
    ];
    expect(mergeOlderMessages(existing, older).map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('applyFrameToConversations', () => {
  const incoming = message({ id: 'm2', conversationId: 'c1', senderId: 'u2', createdAt: 200 });

  it('bumps unread count and last message for incoming messages', () => {
    const list = [conversation()];
    const result = applyFrameToConversations(list, { type: 'message', message: incoming }, 'u1', null, 1);
    expect(result[0].unreadCount).toBe(1);
    expect(result[0].lastMessage?.id).toBe('m2');
  });

  it('does not bump unread for the open conversation', () => {
    const list = [conversation()];
    const result = applyFrameToConversations(list, { type: 'message', message: incoming }, 'u1', 'c1', 1);
    expect(result[0].unreadCount).toBe(0);
    expect(result[0].lastMessage?.id).toBe('m2');
  });

  it('does not bump unread for own messages', () => {
    const own = message({ id: 'm3', senderId: 'u1', createdAt: 300 });
    const list = [conversation()];
    const result = applyFrameToConversations(list, { type: 'message', message: own }, 'u1', null, 1);
    expect(result[0].unreadCount).toBe(0);
    expect(result[0].lastMessage?.id).toBe('m3');
  });

  it('keeps a newer last message when an older frame arrives', () => {
    const list = [conversation({ lastMessage: message({ id: 'm9', createdAt: 500 }) })];
    const older = message({ id: 'm4', conversationId: 'c1', senderId: 'u2', createdAt: 400 });
    const result = applyFrameToConversations(list, { type: 'message', message: older }, 'u1', null, 1);
    expect(result[0].lastMessage?.id).toBe('m9');
  });

  it('updates the last message preview on matching receipt frames only', () => {
    const list = [
      conversation({ lastMessage: message({ id: 'm9', receipt: { deliveredAt: null, readAt: null } }) }),
      conversation({ id: 'c2', lastMessage: message({ id: 'm8', conversationId: 'c2' }) }),
    ];
    const result = applyFrameToConversations(
      list,
      { type: 'receipt', messageId: 'm9', userId: 'u2', status: 'read' },
      'u1',
      null,
      700,
    );
    expect(result[0].lastMessage?.receipt).toEqual({ deliveredAt: 700, readAt: 700 });
    expect(result[1].lastMessage?.receipt).toEqual({ deliveredAt: null, readAt: null });
  });
});

describe('markConversationRead / totalUnread', () => {
  it('clears only the opened conversation badge', () => {
    const list = [conversation({ unreadCount: 3 }), conversation({ id: 'c2', unreadCount: 2 })];
    const result = markConversationRead(list, 'c1');
    expect(result[0].unreadCount).toBe(0);
    expect(result[1].unreadCount).toBe(2);
  });

  it('sums unread counts across conversations', () => {
    expect(totalUnread([conversation({ unreadCount: 3 }), conversation({ unreadCount: 2 })])).toBe(5);
    expect(totalUnread([])).toBe(0);
  });
});

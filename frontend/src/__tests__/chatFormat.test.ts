/**
 * Unit tests for the chat formatting helpers (locale-independent parts).
 */

import { describe, expect, it } from 'vitest';

import { previewText } from '../features/chat/chatFormat';
import type { MessageDto } from '../features/chat/types';

function message(partial: Partial<MessageDto> = {}): MessageDto {
  return {
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u2',
    kind: 'text',
    body: 'hello there',
    video: null,
    createdAt: 100,
    receipt: { deliveredAt: null, readAt: null },
    ...partial,
  };
}

describe('previewText', () => {
  it('falls back to a placeholder for empty conversations', () => {
    expect(previewText(null, 'u1')).toBe('No messages yet');
  });

  it('prefixes own messages with "You:"', () => {
    expect(previewText(message({ senderId: 'u1' }), 'u1')).toBe('You: hello there');
    expect(previewText(message(), 'u1')).toBe('hello there');
  });

  it('renders the video title for video messages', () => {
    const video = message({
      kind: 'video',
      body: null,
      video: { id: 'v1', title: 'Skate run', thumbnailUrl: null },
    });
    expect(previewText(video, 'u1')).toBe('🎬 Skate run');
    expect(previewText({ ...video, senderId: 'u1' }, 'u1')).toBe('You: 🎬 Skate run');
  });

  it('handles video messages without embedded video info', () => {
    expect(previewText(message({ kind: 'video', body: null }), 'u1')).toBe('🎬 Video');
  });
});

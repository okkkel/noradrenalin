/**
 * Unit tests for the chat formatting helpers (locale-independent parts).
 */

import { describe, expect, it } from 'vitest';

import { translate } from '../../core/i18n';
import { dayKey, formatDayLabel, formatListTime, previewText } from './chatFormat';
import type { ChatTranslator } from './chatFormat';
import type { MessageDto } from './types';

/** English translator bound to the bundled catalog (no provider in tests). */
const t: ChatTranslator = (key, params) => translate(key, 'en', null, params);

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
    expect(previewText(null, 'u1', undefined, t)).toBe('No messages yet');
  });

  it('prefixes own messages with "You:"', () => {
    expect(previewText(message({ senderId: 'u1' }), 'u1', undefined, t)).toBe('You: hello there');
    expect(previewText(message(), 'u1', undefined, t)).toBe('hello there');
  });

  it('renders the video title for video messages', () => {
    const video = message({
      kind: 'video',
      body: null,
      video: { id: 'v1', title: 'Skate run', thumbnailUrl: null },
    });
    expect(previewText(video, 'u1', undefined, t)).toBe('🎬 Skate run');
    expect(previewText({ ...video, senderId: 'u1' }, 'u1', undefined, t)).toBe('You: 🎬 Skate run');
  });

  it('handles video messages without embedded video info', () => {
    expect(previewText(message({ kind: 'video', body: null }), 'u1', undefined, t)).toBe(
      '🎬 Video',
    );
  });

  it('renders the decrypted plaintext of envelope messages when available', () => {
    const envelope = message({ body: 'enc:v1:AAAA:BBBB:CCCC' });
    expect(previewText(envelope, 'u1', 'decrypted preview', t)).toBe('decrypted preview');
    expect(previewText({ ...envelope, senderId: 'u1' }, 'u1', 'decrypted preview', t)).toBe(
      'You: decrypted preview',
    );
  });

  it('shows a lock placeholder for envelope messages without plaintext', () => {
    const envelope = message({ body: 'enc:v1:AAAA:BBBB:CCCC' });
    expect(previewText(envelope, 'u1', null, t)).toBe('🔒 Encrypted message');
    expect(previewText(envelope, 'u1', undefined, t)).toBe('🔒 Encrypted message');
    expect(previewText({ ...envelope, senderId: 'u1' }, 'u1', undefined, t)).toBe(
      'You: 🔒 Encrypted message',
    );
  });

  it('never exposes raw ciphertext and keeps plaintext untouched', () => {
    const envelope = message({ body: 'enc:v1:AAAA:BBBB:CCCC' });
    expect(previewText(envelope, 'u1', undefined, t)).not.toContain('enc:v1:');
    expect(previewText(message({ body: 'plain preview' }), 'u1', null, t)).toBe('plain preview');
  });
});

describe('formatListTime', () => {
  const now = () => Math.floor(Date.now() / 1000);

  it('shows the clock time for today', () => {
    const value = formatListTime(now(), t);
    expect(value).toMatch(/\d{1,2}:\d{2}/);
  });

  it('shows "Yesterday" for the previous calendar day', () => {
    expect(formatListTime(now() - 24 * 60 * 60, t)).toBe('Yesterday');
  });

  it('never uses day-month notation within the running week', () => {
    const threeDaysAgo = formatListTime(now() - 3 * 24 * 60 * 60, t);
    expect(threeDaysAgo).not.toBe('Yesterday');
    expect(threeDaysAgo).not.toMatch(/^\d{2}\.\d{2}\.$/);
  });

  it('shows day-month for older messages', () => {
    expect(formatListTime(now() - 30 * 24 * 60 * 60, t)).toMatch(/\d{2}\.\d{2}\./);
  });
});

describe('formatDayLabel / dayKey', () => {
  const now = () => Math.floor(Date.now() / 1000);

  it('labels today and yesterday', () => {
    expect(formatDayLabel(now(), t)).toBe('TODAY');
    expect(formatDayLabel(now() - 24 * 60 * 60, t)).toBe('YESTERDAY');
  });

  it('labels older days with a date instead of TODAY/YESTERDAY', () => {
    const label = formatDayLabel(now() - 5 * 24 * 60 * 60, t);
    expect(label).not.toBe('TODAY');
    expect(label).not.toBe('YESTERDAY');
    expect(label.length).toBeGreaterThan(0);
  });

  it('builds stable local-day keys', () => {
    const at = new Date(2026, 0, 5, 9, 30).getTime() / 1000;
    const laterSameDay = new Date(2026, 0, 5, 23, 59).getTime() / 1000;
    const nextDay = new Date(2026, 0, 6, 0, 1).getTime() / 1000;

    expect(dayKey(at)).toBe('2026-01-05');
    expect(dayKey(laterSameDay)).toBe('2026-01-05');
    expect(dayKey(nextDay)).toBe('2026-01-06');
  });
});

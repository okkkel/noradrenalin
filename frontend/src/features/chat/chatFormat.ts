/**
 * Small formatting helpers of the chat UI (pure).
 */

import { isEnvelope } from '../../core/crypto/e2e';
import type { MessageDto } from './types';

/**
 * One-line preview of a conversation's last message.
 *
 * `enc:v1:` envelopes render the decrypted plaintext when available; without
 * one (locked on this device or still being decrypted) they show a lock
 * placeholder instead of the raw ciphertext.
 */
export function previewText(
  message: MessageDto | null,
  selfUserId: string,
  decryptedBody?: string | null,
): string {
  if (!message) return 'No messages yet';
  const prefix = message.senderId === selfUserId ? 'You: ' : '';
  if (message.kind === 'video') {
    return `${prefix}🎬 ${message.video?.title ?? 'Video'}`;
  }
  if (isEnvelope(message.body)) {
    if (typeof decryptedBody === 'string') return `${prefix}${decryptedBody}`;
    return `${prefix}🔒 Encrypted message`;
  }
  return `${prefix}${message.body ?? ''}`;
}

/** `HH:MM` for a Unix timestamp in seconds. */
export function formatClock(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** Midnight of the local day of `date` (milliseconds since epoch). */
function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Whole-day distance between `date` and `now` (0 = today, 1 = yesterday, …). */
function dayDistance(date: Date, now: Date = new Date()): number {
  return Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
}

/**
 * Compact timestamp for the conversation list: clock time for today,
 * `Yesterday` for yesterday, weekday for the running week, `DD.MM.` before.
 */
export function formatListTime(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const distance = dayDistance(date);
  if (distance <= 0) return formatClock(unixSeconds);
  if (distance === 1) return 'Yesterday';
  if (distance < 7) return date.toLocaleDateString(undefined, { weekday: 'short' });
  return date.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' });
}

/** Day separator label used inside the thread (`TODAY`, `YESTERDAY`, date). */
export function formatDayLabel(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const distance = dayDistance(date);
  if (distance <= 0) return 'TODAY';
  if (distance === 1) return 'YESTERDAY';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: distance > 300 ? 'numeric' : undefined,
  });
}

/**
 * Stable local-day key (`YYYY-MM-DD`) to group messages under day separators.
 * Pure string comparison — no timezone math in the components.
 */
export function dayKey(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

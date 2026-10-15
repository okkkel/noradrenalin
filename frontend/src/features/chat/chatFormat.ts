/**
 * Small formatting helpers of the chat UI (pure).
 */

import type { MessageDto } from './types';

/** One-line preview of a conversation's last message. */
export function previewText(message: MessageDto | null, selfUserId: string): string {
  if (!message) return 'No messages yet';
  const prefix =
    message.senderId === selfUserId ? 'You: ' : message.kind === 'video' ? '' : '';
  if (message.kind === 'video') {
    return `${prefix}🎬 ${message.video?.title ?? 'Video'}`;
  }
  return `${prefix}${message.body ?? ''}`;
}

/** `HH:MM` for a Unix timestamp in seconds. */
export function formatClock(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** `HH:MM` for today, `DD.MM.` otherwise. */
export function formatListTime(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return formatClock(unixSeconds);
  return date.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit' });
}

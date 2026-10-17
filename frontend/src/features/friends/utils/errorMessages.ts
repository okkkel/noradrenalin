/**
 * Error mapping for the social/chat entry points (follow, message).
 *
 * The REST layer (`core/api-client.ts`) surfaces the raw response body as the
 * error message, so a `{ "error": "…" }` JSON body reaches the UI as a string
 * — exactly the raw-JSON-inline bug the toasts fix. This module extracts the
 * human message, maps the known backend texts onto i18n keys and falls back to
 * a generic translated headline plus the untranslated server detail.
 */

import type { TranslateParams } from '../../../core/i18n';

/** Translator shape (`t` from `useTranslation()`), kept structural for tests. */
export type Translator = (key: string, params?: TranslateParams) => string;

/**
 * Exact backend messages of the social/chat feature → i18n keys.
 *
 * Keep in sync with `backend/src/features/{social,chat}/service.rs`; unknown
 * messages fall back to the generic key with the server text as details.
 */
const KNOWN_MESSAGES: Record<string, string> = {
  'Cannot start a conversation with yourself': 'chat.error.self_conversation',
  'This user does not accept messages': 'chat.error.dm_policy_nobody',
  'This user only accepts messages from friends': 'chat.error.dm_policy_friends',
  'You cannot follow yourself': 'friends.follow.error.self',
  'You cannot unfollow yourself': 'friends.follow.error.self',
};

/** Client-side fallback the API layer produces when the server sends no body. */
const GENERIC_CLIENT_MESSAGE = /^Request failed \(\d+\)$/;

/**
 * Extracts a human-readable message from a raw API error.
 *
 * Accepts `Error` instances and raw strings; unwraps JSON `{ "error": … }`
 * bodies; returns `null` for empty input and for the generic client fallback
 * (`Request failed (500)`) so callers do not render noise as "details".
 */
export function parseApiErrorMessage(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw : raw instanceof Error ? raw.message : '';
  const trimmed = text.trim();
  if (!trimmed || GENERIC_CLIENT_MESSAGE.test(trimmed)) return null;

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown };
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      // Not JSON after all — treat the raw text as the message.
    }
  }
  return trimmed;
}

/**
 * Toast-ready copy for a failed social/chat call:
 * `{ message, details? }` with a translated headline and — for unmapped server
 * errors — the raw server detail as the second line.
 */
export function apiErrorMessage(
  t: Translator,
  raw: unknown,
  fallbackKey: string
): { message: string; details?: string } {
  const detail = parseApiErrorMessage(raw);
  const knownKey = detail ? KNOWN_MESSAGES[detail] : undefined;
  if (knownKey) return { message: t(knownKey) };
  if (detail) return { message: t(fallbackKey), details: detail };
  return { message: t(fallbackKey) };
}

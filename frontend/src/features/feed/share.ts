import { logger } from '../../core/logger';
import { interactionsApi } from '../interactions/api';

/**
 * Shared share-flow helpers.
 *
 * Contract (wave 2, user report #5): `POST /api/videos/{id}/share` must only
 * fire **after a share action completed** — never when the share button is
 * clicked or the fallback dialog merely opens. Cancelling the native sheet
 * (`AbortError`) does not count.
 */

/** Outcome of an attempt to open the OS share sheet. */
export type NativeShareOutcome = 'shared' | 'cancelled' | 'unavailable';

/** True when `navigator.share` is usable in this browser. */
export function canNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/** Detects a user-cancelled native share (AbortError has no sync counterpart). */
function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: string }).name === 'AbortError'
  );
}

/**
 * Turns a (possibly relative) share URL into an absolute deep link.
 *
 * The backend may return a relative `/video/{id}`; native share, clipboard and
 * messengers all need an absolute URL.
 */
export function absoluteShareUrl(shareUrl: string, origin?: string): string {
  const base =
    origin ??
    (typeof window !== 'undefined' && window.location ? window.location.origin : 'http://localhost');
  try {
    return new URL(shareUrl, base).toString();
  } catch {
    return shareUrl;
  }
}

/**
 * Attempts the Web Share API for an absolute video deep link.
 *
 * Must be called while the user gesture is still fresh. Distinguishes
 * cancellation (`'cancelled'`, counts as no share) from unavailability
 * (`'unavailable'`, the caller should open the fallback dialog).
 */
export async function tryNativeShare(url: string, title?: string): Promise<NativeShareOutcome> {
  if (!canNativeShare()) {
    return 'unavailable';
  }
  const navigatorWithShare = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (typeof navigatorWithShare.canShare === 'function' && !navigatorWithShare.canShare({ url })) {
    return 'unavailable';
  }

  try {
    const data: ShareData = title === undefined ? { url } : { title, url };
    await navigator.share(data);
    return 'shared';
  } catch (error) {
    if (isAbortError(error)) {
      return 'cancelled';
    }
    // Log the error name only — messages can embed URLs.
    logger.warn('[Swipe] share', 'Native share failed, falling back', {
      errorName: error instanceof Error ? error.name : 'unknown',
    });
    return 'unavailable';
  }
}

/** Result of {@link shareExternally}. */
export type ExternalShareResult = 'counted' | 'cancelled' | 'fallback';

/**
 * Runs the "share button" flow: native sheet first, fallback dialog only when
 * native sharing is unavailable. `countShare` is invoked exactly once and only
 * for a *completed* share, never for a cancellation.
 */
export async function shareExternally(opts: {
  url: string;
  title?: string;
  /** Persists the share count (e.g. `POST /api/videos/{id}/share`). */
  countShare: () => void | Promise<void>;
  /** Opens the fallback dialog. */
  openFallback: () => void;
}): Promise<ExternalShareResult> {
  const outcome = await tryNativeShare(opts.url, opts.title);
  if (outcome === 'shared') {
    await opts.countShare();
    return 'counted';
  }
  if (outcome === 'unavailable') {
    opts.openFallback();
    return 'fallback';
  }
  return 'cancelled';
}

/**
 * `POST /api/videos/{id}/share` — records one completed share and resolves the
 * fresh share counter (or `null` when the request failed; the caller keeps the
 * previous number).
 */
export async function countShare(videoId: string): Promise<number | null> {
  const result = await interactionsApi.share(videoId);
  if (!result.ok) {
    logger.warn('[Swipe] share', 'Recording the share failed', {
      videoId,
      statusCode: result.error.statusCode,
    });
    return null;
  }
  return result.data.shareCount;
}

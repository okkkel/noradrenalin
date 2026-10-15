// The fallback sheet intentionally co-locates the native-share helper that
// callers (FeedPage, VideoDetailPage) invoke while they still hold the user
// gesture.
/* eslint-disable react-refresh/only-export-components */
import { useCallback, useState } from 'react';
import { logger } from '../../../core/logger';

/** Props for {@link ShareMenu}. */
export interface ShareMenuProps {
  /** Absolute URL to share (from the backend share payload). */
  url: string;
  /** Called when the sheet should close. */
  onClose: () => void;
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
 * Attempts the Web Share API for an absolute video deep link (F11).
 *
 * Called by the share caller while the user gesture is still fresh (rather
 * than from an effect), so the native sheet can attach to the click. Resolves
 * `true` when the native sheet was shown — a user cancellation also counts as
 * handled — and `false` when the Web Share API is unavailable or failed, in
 * which case the caller should open the {@link ShareMenu} fallback instead.
 */
export async function tryNativeShare(url: string, title?: string): Promise<boolean> {
  if (typeof navigator.share !== 'function') {
    return false;
  }
  if (typeof navigator.canShare === 'function' && !navigator.canShare({ url })) {
    return false;
  }

  try {
    const data: ShareData = title === undefined ? { url } : { title, url };
    await navigator.share(data);
    return true;
  } catch (error) {
    if (isAbortError(error)) {
      return true;
    }
    logger.warn('[Swipe] ShareMenu', 'Native share unavailable, showing fallback menu', error);
    return false;
  }
}

/**
 * Fallback share sheet shown when {@link tryNativeShare} cannot open the
 * native share sheet. Presentational: offers WhatsApp (`wa.me`) and a
 * copy-to-clipboard action.
 */
export function ShareMenu({ url, onClose }: ShareMenuProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (error) {
      // Kleinfix #10: never swallow clipboard failures silently.
      logger.warn('[Swipe] ShareMenu', 'Clipboard write failed', error);
    }
  }, [url]);

  const whatsAppHref = `https://wa.me/?text=${encodeURIComponent(url)}`;

  return (
    <div className="fixed inset-0 z-modal flex items-end justify-center" data-purpose="share-menu">
      <div
        className="absolute inset-0 bg-black/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-modal-sm m-4 rounded-2xl border border-border-subtle bg-surface-low p-4 shadow-glass">
        <div className="flex items-center justify-between mb-3">
          <strong className="text-body-md text-text-primary">Share video</strong>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share menu"
            className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <p className="mb-4 text-caption-sm text-text-secondary break-all">{url}</p>

        <div className="flex flex-col gap-2">
          <a
            href={whatsAppHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="flex items-center gap-3 px-4 py-3 rounded-xl border border-border-default text-body-sm text-text-primary hover:border-border-strong hover:bg-surface-hover transition-colors"
          >
            <span className="material-symbols-outlined text-icon-lg">chat</span>
            Share on WhatsApp
          </a>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex items-center gap-3 px-4 py-3 rounded-xl border border-border-default text-body-sm text-text-primary hover:border-border-strong hover:bg-surface-hover transition-colors"
          >
            <span className="material-symbols-outlined text-icon-lg">
              {copied ? 'check' : 'content_copy'}
            </span>
            {copied ? 'Link copied' : 'Copy link'}
          </button>
        </div>
      </div>
    </div>
  );
}

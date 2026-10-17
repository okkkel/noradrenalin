import { useEffect, useState, type RefObject } from 'react';

/** Letterbox insets (css px) that keep an overlay on the frame's edge. */
export interface VideoFrameInsets {
  /** Distance from the box's left/right edge to the rendered frame. */
  x: number;
  /** Distance from the box's top/bottom edge to the rendered frame. */
  y: number;
}

/**
 * Insets of the `object-fit: contain` frame inside its box.
 *
 * The frame keeps its intrinsic ratio and is centered, so the bars on either
 * side are half of the remaining space. Unusable inputs resolve to zero
 * insets (the frame fills the box).
 */
export function letterboxInsets(
  boxWidth: number,
  boxHeight: number,
  frameAspectRatio: number,
): VideoFrameInsets {
  if (
    !Number.isFinite(boxWidth) ||
    !Number.isFinite(boxHeight) ||
    !Number.isFinite(frameAspectRatio) ||
    boxWidth <= 0 ||
    boxHeight <= 0 ||
    frameAspectRatio <= 0
  ) {
    return { x: 0, y: 0 };
  }
  const frameWidth = Math.min(boxWidth, boxHeight * frameAspectRatio);
  const frameHeight = Math.min(boxHeight, boxWidth / frameAspectRatio);
  return {
    x: Math.max((boxWidth - frameWidth) / 2, 0),
    y: Math.max((boxHeight - frameHeight) / 2, 0),
  };
}

/**
 * Measures the letterbox insets of a `contain`-fitted frame inside `boxRef`.
 *
 * Only active for the wide (landscape) stage: there the player box spans the
 * whole stage while the frame itself is centered and may be narrower, so
 * overlays (the interaction rail) need the measured offset to sit on the
 * frame's actual edge instead of the window edge. Re-measures on resize via
 * `ResizeObserver` (no-op when unavailable, e.g. jsdom). Returns `null`
 * while disabled/unmeasured — callers fall back to their static inset.
 */
export function useVideoFrameInsets(options: {
  /** Whether measuring is wanted at all (wide stage with a known ratio). */
  enabled: boolean;
  /** Intrinsic frame ratio from `useVideoOrientation`. */
  frameAspectRatio: number | null;
  /** The rendered player box (`.feed-player`). */
  boxRef: RefObject<HTMLElement | null>;
}): VideoFrameInsets | null {
  const { enabled, frameAspectRatio, boxRef } = options;
  const [insets, setInsets] = useState<VideoFrameInsets | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!enabled || !frameAspectRatio || frameAspectRatio <= 0 || !box) {
      // Deferred (same pattern as the feed page) so the reset does not run
      // synchronously inside the effect body.
      void Promise.resolve().then(() => setInsets(null));
      return;
    }

    const update = () => {
      const rect = box.getBoundingClientRect();
      setInsets(letterboxInsets(rect.width, rect.height, frameAspectRatio));
    };

    // First measurement is deferred as well; live updates arrive from the
    // observer callback (not the effect body).
    void Promise.resolve().then(update);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(box);
    return () => observer.disconnect();
  }, [enabled, frameAspectRatio, boxRef]);

  return insets;
}

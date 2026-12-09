import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { useTranslation } from '../../../core/i18n';
import { Icon } from '../../../core/ui';

/** Props for {@link SeekBar}. */
export interface SeekBarProps {
  /** Current playback position in seconds. */
  currentTime: number;
  /** Media duration in seconds; `0` renders the idle bar. */
  duration: number;
  /** Called with the target position (clamped to `[0, duration]`). */
  onSeek(timeSeconds: number): void;
  /** Additional classes (e.g. `flex-1`). */
  className?: string;
}

/** Keyboard seek step in seconds. */
const SEEK_STEP_SECONDS = 5;

/**
 * Clickable/seekable progress bar (design: hairline track, sage fill, no
 * shadow). Exposed as a slider for keyboard users (arrows, Home/End).
 *
 * Drag scrubbing (pointer events — mouse and touch): `pointerdown` on the bar
 * seeks immediately, `pointermove` scrubs live through the existing `onSeek`
 * player flow (the parent mirrors position/time as a preview) and `pointerup`
 * finalises the seek. `touch-action: none` keeps the snap feed from scrolling
 * underneath the drag. Click and keyboard behaviour are unchanged.
 */
export function SeekBar({ currentTime, duration, onSeek, className = '' }: SeekBarProps) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  /** Set synchronously on pointerdown — the state value lags fast moves. */
  const draggingRef = useRef(false);
  /** Latest scrub position, re-applied on release ("let go"). */
  const lastTimeRef = useRef<number | null>(null);

  const hasDuration = Number.isFinite(duration) && duration > 0;
  const percent = hasDuration
    ? Math.min(Math.max((currentTime / duration) * 100, 0), 100)
    : 0;

  const seekTo = useCallback(
    (timeSeconds: number) => {
      if (!hasDuration) return;
      onSeek(Math.min(Math.max(timeSeconds, 0), duration));
    },
    [duration, hasDuration, onSeek],
  );

  /** Target position for a pointer at `clientX` (`null` without geometry). */
  const timeFromPointer = (element: HTMLElement, clientX: number): number | null => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    return ratio * duration;
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!hasDuration) return;
    const element = event.currentTarget;
    draggingRef.current = true;
    setDragging(true);
    // Pointer capture keeps move/up on the bar even when the pointer leaves
    // it mid-drag (guarded: some environments lack/deny capture).
    if (typeof element.setPointerCapture === 'function') {
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // Unknown pointer id — handlers still work without capture.
      }
    }
    const target = timeFromPointer(element, event.clientX);
    if (target !== null) {
      lastTimeRef.current = target;
      seekTo(target);
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const target = timeFromPointer(event.currentTarget, event.clientX);
    if (target === null) return;
    lastTimeRef.current = target;
    seekTo(target);
  };

  /**
   * Ends the drag; `commit` re-applies the final position ("let go") — from
   * the release event when available, otherwise from the last move.
   */
  const endDrag = (
    commit: boolean,
    release?: { clientX: number; element: HTMLElement },
  ) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    let final = lastTimeRef.current;
    lastTimeRef.current = null;
    if (!commit || final === null) return;
    if (release) {
      const fresh = timeFromPointer(release.element, release.clientX);
      if (fresh !== null) final = fresh;
    }
    seekTo(final);
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!hasDuration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
    seekTo(ratio * duration);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        seekTo(currentTime - SEEK_STEP_SECONDS);
        break;
      case 'ArrowRight':
        event.preventDefault();
        seekTo(currentTime + SEEK_STEP_SECONDS);
        break;
      case 'Home':
        event.preventDefault();
        seekTo(0);
        break;
      case 'End':
        event.preventDefault();
        seekTo(duration);
        break;
      default:
        break;
    }
  };

  return (
    <div
      aria-label={t('player.a11y.seek')}
      aria-valuemax={Math.round(duration)}
      aria-valuemin={0}
      aria-valuenow={Math.round(currentTime)}
      className={`group/seek relative flex h-4 cursor-pointer touch-none select-none items-center ${className}`}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onPointerCancel={() => endDrag(false)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) =>
        endDrag(true, { clientX: event.clientX, element: event.currentTarget })
      }
      role="slider"
      tabIndex={0}
    >
      <div className="h-1 w-full overflow-hidden rounded-full bg-border-strong">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-100 ease-linear"
          style={{ width: `${percent}%` }}
        />
      </div>
      {/* Drag affordance: a small handle appears on hover/focus/drag. */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary transition-opacity ${
          dragging ? 'opacity-100' : 'opacity-0 group-hover/seek:opacity-100'
        }`}
        style={{ left: `${percent}%` }}
      />
    </div>
  );
}

/** Props for {@link MuteToggle}. */
export interface MuteToggleProps {
  /** Current mute state. */
  muted: boolean;
  /** Toggles mute (videos start muted; this is the unmute control). */
  onToggle(): void;
  /** Additional classes (e.g. hover-visibility in the feed). */
  className?: string;
}

/** Speaker toggle rendered as a design-compliant icon action. */
export function MuteToggle({ muted, onToggle, className = '' }: MuteToggleProps) {
  const { t } = useTranslation();
  return (
    <button
      aria-label={muted ? t('player.a11y.unmute') : t('player.a11y.mute')}
      aria-pressed={!muted}
      className={className || 'icon-btn icon-btn--sm'}
      onClick={onToggle}
      type="button"
    >
      <Icon name={muted ? 'volume_off' : 'volume_up'} size={18} />
    </button>
  );
}

import { useCallback, type KeyboardEvent, type MouseEvent } from 'react';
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
 */
export function SeekBar({ currentTime, duration, onSeek, className = '' }: SeekBarProps) {
  const { t } = useTranslation();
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
      className={`group/seek relative flex h-4 cursor-pointer items-center ${className}`}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      role="slider"
      tabIndex={0}
    >
      <div className="h-1 w-full overflow-hidden rounded-full bg-border-strong">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-100 ease-linear"
          style={{ width: `${percent}%` }}
        />
      </div>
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
      className={`flex h-8 w-8 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary ${className}`}
      onClick={onToggle}
      type="button"
    >
      <Icon name={muted ? 'volume_off' : 'volume_up'} size={18} />
    </button>
  );
}

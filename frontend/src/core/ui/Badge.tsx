import { type ReactNode } from 'react';

import { Icon } from './Icon';

export interface BadgeProps {
  /** Badge variant */
  variant?: 'default' | 'primary' | 'success' | 'warning' | 'error' | 'outline';
  /** Size variant */
  size?: 'sm' | 'md' | 'lg';
  /** Whether badge is removable */
  removable?: boolean;
  /** Callback when remove button clicked */
  onRemove?: () => void;
  /** Children content */
  children: ReactNode;
  /** Additional className */
  className?: string;
}

/**
 * Badge/Tag component for labels, status indicators, etc. (single source of
 * truth). Variants/sizes and the remove button live in the `.badge*` classes
 * of `src/index.css`.
 */
export function Badge({
  variant = 'default',
  size = 'md',
  removable = false,
  onRemove,
  children,
  className = '',
}: BadgeProps) {
  const classes = ['badge', `badge--${variant}`, `badge--${size}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes}>
      {children}
      {removable && (
        <button
          type="button"
          onClick={onRemove}
          className="badge__remove"
          aria-label="Remove"
        >
          <svg className="badge__remove-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      )}
    </span>
  );
}

export interface ChipProps extends BadgeProps {
  /** Left icon */
  leftIcon?: ReactNode;
  /** Right icon */
  rightIcon?: ReactNode;
  /** Click handler (makes chip interactive) */
  onClick?: () => void;
  /** Whether chip is selected */
  selected?: boolean;
}

/**
 * Chip component - interactive badge for filters, categories, etc.
 * Selected state is exposed through `aria-pressed` and styled in the
 * `.chip*` classes of `src/index.css`.
 */
export function Chip({
  variant = 'outline',
  size = 'md',
  leftIcon,
  rightIcon,
  onClick,
  selected = false,
  children,
  className = '',
  ...props
}: ChipProps) {
  const isInteractive = typeof onClick === 'function';

  const classes = [
    'chip',
    `chip--${variant}`,
    `chip--${size}`,
    isInteractive ? 'chip--interactive' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      onClick={onClick}
      className={classes}
      aria-pressed={selected}
      {...props}
    >
      {leftIcon && <span className="btn__icon" aria-hidden="true">{leftIcon}</span>}
      {children}
      {rightIcon && <span className="btn__icon" aria-hidden="true">{rightIcon}</span>}
    </button>
  );
}

export type OverlayBadgePosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface OverlayBadgeProps {
  /** Corner of the thumbnail (default `bottom-right`, e.g. duration). */
  position?: OverlayBadgePosition;
  /**
   * `dark` (default) = 60% scrim (duration), `tag` = blurred 50% scrim
   * (topic label), `live` = sage accent badge.
   */
  tone?: 'dark' | 'tag' | 'live';
  /** Renders the pulsing sage pip before the label (live state). */
  pip?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * Overlay badge for media thumbnails (duration, topic tag, LIVE).
 * Positions/tones live in the `.overlay-badge*` classes of `src/index.css`.
 */
export function OverlayBadge({
  position = 'bottom-right',
  tone = 'dark',
  pip = false,
  children,
  className = '',
}: OverlayBadgeProps) {
  const classes = [
    'overlay-badge',
    `overlay-badge--${position}`,
    tone === 'dark' ? '' : `overlay-badge--${tone}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes}>
      {pip && <span className="overlay-badge__pip" aria-hidden="true" />}
      {children}
    </span>
  );
}

export interface CountBadgeProps {
  /** Material Symbols icon name (default `play_arrow`). */
  icon?: string;
  /** Renders as an absolute thumbnail overlay (bottom-left) instead of inline meta text. */
  overlay?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * View/counter badge with a leading icon — inline in card meta rows or as a
 * bottom-left thumbnail overlay. Styling lives in the `.count-badge` /
 * `.overlay-badge` classes of `src/index.css`.
 */
export function CountBadge({
  icon = 'play_arrow',
  overlay = false,
  children,
  className = '',
}: CountBadgeProps) {
  const classes = [overlay ? 'overlay-badge overlay-badge--bottom-left' : 'count-badge', className]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes}>
      <Icon name={icon} size={overlay ? 14 : 16} />
      {children}
    </span>
  );
}

export interface TagProps {
  children: ReactNode;
  className?: string;
}

/**
 * Small static hashtag/label chip (rounded rect, sage on muted sage).
 * Styling lives in the `.tag` class of `src/index.css`.
 */
export function Tag({ children, className = '' }: TagProps) {
  return <span className={['tag', className].filter(Boolean).join(' ')}>{children}</span>;
}

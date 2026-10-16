/**
 * Shared Material Symbols wrapper (wave-2 foundation freeze).
 *
 * All feature UI renders icons through this component so sizing, weight and
 * fill states stay consistent. `name` is the Material Symbols ligature name
 * (e.g. "favorite"); `filled` switches to the active/FILL-1 state.
 */

export interface IconProps {
  /** Material Symbols ligature name. */
  name: string;
  /** Pixel font size; defaults to the `.icon` base size (20px). */
  size?: number;
  /** Active/filled state (`.icon--filled`), default `false`. */
  filled?: boolean;
  /** Additional classes (color, spacing, …). */
  className?: string;
  /** Accessible label; when omitted the icon is hidden from screen readers. */
  ariaLabel?: string;
}

export function Icon({ name, size, filled = false, className = '', ariaLabel }: IconProps) {
  const classes = [
    'material-symbols-outlined icon',
    filled ? 'icon--filled' : 'icon--outlined',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      className={classes}
      style={size !== undefined ? { fontSize: `${size}px` } : undefined}
      aria-hidden={!ariaLabel}
      aria-label={ariaLabel}
      role={ariaLabel ? 'img' : undefined}
    >
      {name}
    </span>
  );
}

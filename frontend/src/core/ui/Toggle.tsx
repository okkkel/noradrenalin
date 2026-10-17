import { forwardRef, type ButtonHTMLAttributes } from 'react';

/**
 * On/off switch (single source of truth).
 *
 * All track/knob geometry, colors, hover/focus/disabled states and the sliding
 * motion live in the `.toggle*` classes of `src/index.css`; this file only
 * renders the markup and state. Feature code passes `checked`/`onChange` (plus
 * an optional `size`/`ariaLabel`) and must not restyle track or knob.
 *
 * A native `<button>` provides Space/Enter activation for free; `role="switch"`
 * and `aria-checked` expose the state to assistive technology.
 */
export interface ToggleProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'type'> {
  /** Current on/off state. */
  checked: boolean;
  /** Called with the next state when the user activates the switch. */
  onChange: (checked: boolean) => void;
  /** Size variant (`sm`/`md`, geometry only — analog `Button`). */
  size?: 'sm' | 'md';
  /** Accessible label (analog `Icon`); omit only when a labelled row wraps it. */
  ariaLabel?: string;
}

export const Toggle = forwardRef<HTMLButtonElement, ToggleProps>(
  ({ checked, onChange, size = 'md', ariaLabel, disabled = false, className = '', ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      data-state={checked ? 'on' : 'off'}
      className={`toggle toggle--${size} ${className}`.trim()}
      onClick={() => onChange(!checked)}
      {...props}
    >
      <span className="toggle__knob" aria-hidden="true" />
    </button>
  )
);

Toggle.displayName = 'Toggle';

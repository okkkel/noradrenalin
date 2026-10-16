import { forwardRef, type InputHTMLAttributes } from 'react';

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'onChange'> {
  /** Label text */
  label?: string;
  /** Hint text */
  hint?: string;
  /** Size variant */
  size?: 'sm' | 'md' | 'lg';
  /** Called with the new checked state */
  onChange?: (checked: boolean) => void;
}

/**
 * Switch/Toggle component
 */
export const Switch = forwardRef<HTMLInputElement, SwitchProps>(
  ({ label, hint, size = 'md', id, className = '', onChange, ...props }, ref) => {
    const switchId = id || `switch-${Math.random().toString(36).slice(2, 9)}`;
    const hintId = hint ? `${switchId}-hint` : undefined;

    const sizeClasses = {
      sm: 'w-8 h-5',
      md: 'w-11 h-6',
      lg: 'w-14 h-7',
    };

    const thumbSizeClasses = {
      sm: 'w-4 h-4',
      md: 'w-5 h-5',
      lg: 'w-6 h-6',
    };

    const thumbTranslateClasses = {
      sm: 'data-[state=checked]:translate-x-4',
      md: 'data-[state=checked]:translate-x-5',
      lg: 'data-[state=checked]:translate-x-7',
    };

    return (
      <label className={`inline-flex items-center gap-3 cursor-pointer ${className}`}>
        <div className="relative flex items-center">
          <input
            ref={ref}
            type="checkbox"
            id={switchId}
            role="switch"
            className="peer appearance-none w-0 h-0 absolute"
            aria-describedby={hintId}
            onChange={(event) => onChange?.(event.target.checked)}
            {...props}
          />
          <span
            className={`${sizeClasses[size]} bg-border-default rounded-full peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface peer-checked:bg-primary transition-colors duration-fast relative after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:transition-transform after:duration-fast ${thumbSizeClasses[size]} ${thumbTranslateClasses[size]}`}
            aria-hidden="true"
          />
        </div>
        <div className="flex flex-col">
          {label && <span className="text-body-sm text-text-primary font-medium">{label}</span>}
          {hint && <span id={hintId} className="text-caption-sm text-text-muted">{hint}</span>}
        </div>
      </label>
    );
  }
);

Switch.displayName = 'Switch';
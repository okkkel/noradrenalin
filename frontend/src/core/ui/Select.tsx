import { forwardRef, type SelectHTMLAttributes } from 'react';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size' | 'onChange'> {
  /** Label text */
  label?: string;
  /** Hint/error text */
  hint?: string;
  /** Error state */
  error?: boolean;
  /** Options array */
  options: readonly SelectOption[];
  /** Placeholder text */
  placeholder?: string;
  /** Size variant */
  size?: 'sm' | 'md' | 'lg';
  /** Called with the selected value */
  onChange?: (value: string) => void;
}

/**
 * Select/Dropdown component
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, hint, error = false, options, placeholder, size = 'md', className = '', id, onChange, ...props }, ref) => {
    const selectId = id || `select-${Math.random().toString(36).slice(2, 9)}`;
    const hintId = hint ? `${selectId}-hint` : undefined;
    const errorId = error ? `${selectId}-error` : undefined;

    const baseClasses =
      'w-full appearance-none bg-surface-high text-text-primary border transition-colors duration-fast focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed';

    const sizeClasses = {
      sm: 'px-3 py-2 text-caption-md rounded-lg pr-8',
      md: 'px-4 py-2.5 text-body-sm rounded-xl pr-10',
      lg: 'px-4 py-3 text-body-md rounded-xl pr-10',
    };

    const stateClasses = error
      ? 'border-error/50 focus:ring-error/50'
      : 'border-border-default hover:border-border-strong focus:border-transparent';

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={selectId} className="block text-caption-lg text-text-secondary mb-1.5 font-medium">
            {label}
          </label>
        )}
        <div className="relative">
          <select
            ref={ref}
            id={selectId}
            className={`${baseClasses} ${sizeClasses[size]} ${stateClasses} ${className}`}
            aria-describedby={`${hintId ?? ''} ${errorId ?? ''}`.trim() || undefined}
            aria-invalid={error}
            onChange={(event) => onChange?.(event.target.value)}
            {...props}
          >
            {placeholder && (
              <option value="" disabled>
                {placeholder}
              </option>
            )}
            {options.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            ))}
          </select>
          <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-muted">
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </div>
        </div>
        {error && (
          <p id={errorId} className="mt-1.5 text-caption-sm text-error" role="alert">
            {hint}
          </p>
        )}
        {!error && hint && (
          <p id={hintId} className="mt-1.5 text-caption-sm text-text-muted">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Select.displayName = 'Select';
import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** Label text */
  label?: string;
  /** Hint/error text */
  hint?: string;
  /** Error state */
  error?: boolean;
  /** Left icon */
  leftIcon?: React.ReactNode;
  /** Right icon */
  rightIcon?: React.ReactNode;
  /** Input size */
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Primitive Input component
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, hint, error = false, leftIcon, rightIcon, size = 'md', className = '', id, ...props }, ref) => {
    const inputId = id || `input-${Math.random().toString(36).slice(2, 9)}`;
    const hintId = hint ? `${inputId}-hint` : undefined;
    const errorId = error ? `${inputId}-error` : undefined;

    const baseClasses =
      'w-full bg-surface-high text-text-primary border transition-colors duration-fast placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed';

    const sizeClasses = {
      sm: 'px-3 py-2 text-caption-md rounded-lg',
      md: 'px-4 py-2.5 text-body-sm rounded-xl',
      lg: 'px-4 py-3 text-body-md rounded-xl',
    };

    const stateClasses = error
      ? 'border-error/50 focus:ring-error/50'
      : 'border-border-default hover:border-border-strong focus:border-transparent';

    const iconClasses = 'absolute inset-y-0 flex items-center text-text-muted pointer-events-none';
    const leftIconClass = leftIcon ? 'pl-10' : '';
    const rightIconClass = rightIcon ? 'pr-10' : '';

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={inputId} className="block text-caption-lg text-text-secondary mb-1.5 font-medium">
            {label}
          </label>
        )}
        <div className="relative">
          {leftIcon && <span className={`${iconClasses} left-3`} aria-hidden="true">{leftIcon}</span>}
          <input
            ref={ref}
            id={inputId}
            className={`${baseClasses} ${sizeClasses[size]} ${stateClasses} ${leftIconClass} ${rightIconClass} ${className}`}
            aria-describedby={hintId || errorId}
            aria-invalid={error}
            {...props}
          />
          {rightIcon && <span className={`${iconClasses} right-3`} aria-hidden="true">{rightIcon}</span>}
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

Input.displayName = 'Input';

export interface TextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'size'> {
  /** Label text */
  label?: string;
  /** Hint/error text */
  hint?: string;
  /** Error state */
  error?: boolean;
  /** Input size */
  size?: 'sm' | 'md' | 'lg';
  /** Show character count */
  maxLength?: number;
}

/**
 * Primitive Textarea component
 */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, hint, error = false, size = 'md', maxLength, className = '', id, ...props }, ref) => {
    const textareaId = id || `textarea-${Math.random().toString(36).slice(2, 9)}`;
    const hintId = hint ? `${textareaId}-hint` : undefined;
    const errorId = error ? `${textareaId}-error` : undefined;
    const counterId = maxLength ? `${textareaId}-counter` : undefined;

    const baseClasses =
      'w-full bg-surface-high text-text-primary border transition-colors duration-fast placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent disabled:opacity-50 disabled:cursor-not-allowed resize-none';

    const sizeClasses = {
      sm: 'px-3 py-2 text-caption-md rounded-lg',
      md: 'px-4 py-2.5 text-body-sm rounded-xl',
      lg: 'px-4 py-3 text-body-md rounded-xl',
    };

    const stateClasses = error
      ? 'border-error/50 focus:ring-error/50'
      : 'border-border-default hover:border-border-strong focus:border-transparent';

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={textareaId} className="block text-caption-lg text-text-secondary mb-1.5 font-medium">
            {label}
          </label>
        )}
        <div className="relative">
          <textarea
            ref={ref}
            id={textareaId}
            className={`${baseClasses} ${sizeClasses[size]} ${stateClasses} ${className}`}
            aria-describedby={`${hintId ?? ''} ${errorId ?? ''} ${counterId ?? ''}`.trim() || undefined}
            aria-invalid={error}
            maxLength={maxLength}
            {...props}
          />
          {maxLength && (
            <div id={counterId} className="absolute bottom-2 right-2 text-caption-xs text-text-muted pointer-events-none">
              {(props.value as string)?.length ?? 0} / {maxLength}
            </div>
          )}
        </div>
        {error && (
          <p id={errorId} className="mt-1.5 text-caption-sm text-error" role="alert">
            {hint}
          </p>
        )}
        {!error && hint && !maxLength && (
          <p id={hintId} className="mt-1.5 text-caption-sm text-text-muted">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';
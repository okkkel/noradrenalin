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
 * Primitive Input component (single source of truth).
 *
 * Label/hint/counter typography and the control skin (sizes, hover, focus,
 * error, disabled) live in the `.field*` / `.input*` classes of
 * `src/index.css`; this file owns ids, ARIA wiring and the icon slots.
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, hint, error = false, leftIcon, rightIcon, size = 'md', className = '', id, ...props }, ref) => {
    const inputId = id || `input-${Math.random().toString(36).slice(2, 9)}`;
    const hintId = hint ? `${inputId}-hint` : undefined;
    const errorId = error ? `${inputId}-error` : undefined;

    const inputClasses = [
      'input',
      `input--${size}`,
      error ? 'input--error' : '',
      leftIcon ? 'input--with-left-icon' : '',
      rightIcon ? 'input--with-right-icon' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div className="field">
        {label && (
          <label htmlFor={inputId} className="field__label">
            {label}
          </label>
        )}
        <div className="input-wrap">
          {leftIcon && <span className="input__icon input__icon--left" aria-hidden="true">{leftIcon}</span>}
          <input
            ref={ref}
            id={inputId}
            className={inputClasses}
            aria-describedby={hintId || errorId}
            aria-invalid={error}
            {...props}
          />
          {rightIcon && <span className="input__icon input__icon--right" aria-hidden="true">{rightIcon}</span>}
        </div>
        {error && (
          <p id={errorId} className="field__error" role="alert">
            {hint}
          </p>
        )}
        {!error && hint && (
          <p id={hintId} className="field__hint">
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
 * Primitive Textarea component (single source of truth).
 *
 * Shares the `.input*` skin with `Input` and adds the `.textarea`
 * (no resize) behaviour plus the `.field__counter` element.
 */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, hint, error = false, size = 'md', maxLength, className = '', id, ...props }, ref) => {
    const textareaId = id || `textarea-${Math.random().toString(36).slice(2, 9)}`;
    const hintId = hint ? `${textareaId}-hint` : undefined;
    const errorId = error ? `${textareaId}-error` : undefined;
    const counterId = maxLength ? `${textareaId}-counter` : undefined;

    const textareaClasses = [
      'input',
      'textarea',
      `input--${size}`,
      error ? 'input--error' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div className="field">
        {label && (
          <label htmlFor={textareaId} className="field__label">
            {label}
          </label>
        )}
        <div className="input-wrap">
          <textarea
            ref={ref}
            id={textareaId}
            className={textareaClasses}
            aria-describedby={`${hintId ?? ''} ${errorId ?? ''} ${counterId ?? ''}`.trim() || undefined}
            aria-invalid={error}
            maxLength={maxLength}
            {...props}
          />
          {maxLength && (
            <div id={counterId} className="field__counter">
              {(props.value as string)?.length ?? 0} / {maxLength}
            </div>
          )}
        </div>
        {error && (
          <p id={errorId} className="field__error" role="alert">
            {hint}
          </p>
        )}
        {!error && hint && !maxLength && (
          <p id={hintId} className="field__hint">
            {hint}
          </p>
        )}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';

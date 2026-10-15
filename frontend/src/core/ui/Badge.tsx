import { type ReactNode } from 'react';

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
 * Badge/Tag component for labels, status indicators, etc.
 */
export function Badge({
  variant = 'default',
  size = 'md',
  removable = false,
  onRemove,
  children,
  className = '',
}: BadgeProps) {
  const variantClasses = {
    default: 'bg-surface-high text-text-primary border border-border-default',
    primary: 'bg-primary-muted text-primary border border-primary/30',
    success: 'bg-success/15 text-success border border-success/30',
    warning: 'bg-warning/15 text-warning border border-warning/30',
    error: 'bg-error/15 text-error border border-error/30',
    outline: 'bg-transparent text-text-secondary border border-border-default',
  };

  const sizeClasses = {
    sm: 'px-2 py-0.5 text-caption-xs gap-1',
    md: 'px-2.5 py-1 text-caption-sm gap-1.5',
    lg: 'px-3 py-1.5 text-caption-md gap-2',
  };

  const removeButtonSize = {
    sm: 'w-4 h-4',
    md: 'w-5 h-5',
    lg: 'w-6 h-6',
  };

  return (
    <span
      className={`inline-flex items-center font-medium rounded-full border transition-colors ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
    >
      {children}
      {removable && (
        <button
          type="button"
          onClick={onRemove}
          className={`flex-shrink-0 rounded-full hover:bg-black/10 transition-colors ${removeButtonSize[size]} flex items-center justify-center`}
          aria-label="Remove"
        >
          <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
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

  const variantClasses = {
    default: 'bg-surface-high text-text-primary border border-border-default',
    primary: selected ? 'bg-primary text-text-inverse border-primary' : 'bg-primary-muted text-primary border-primary/30',
    success: 'bg-success/15 text-success border-success/30',
    warning: 'bg-warning/15 text-warning border-warning/30',
    error: 'bg-error/15 text-error border-error/30',
    outline: selected ? 'bg-primary text-text-inverse border-primary' : 'bg-transparent text-text-secondary border-border-default',
  };

  const sizeClasses = {
    sm: 'px-2.5 py-1 text-caption-xs gap-1',
    md: 'px-3 py-1.5 text-caption-sm gap-1.5',
    lg: 'px-4 py-2 text-caption-md gap-2',
  };

  const interactiveClasses = isInteractive
    ? 'cursor-pointer active:scale-98 transition-transform hover:bg-surface-hover'
    : '';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center font-medium rounded-full border transition-colors ${variantClasses[variant]} ${sizeClasses[size]} ${interactiveClasses} ${className}`}
      aria-pressed={selected}
      {...props}
    >
      {leftIcon && <span className="flex-shrink-0" aria-hidden="true">{leftIcon}</span>}
      {children}
      {rightIcon && <span className="flex-shrink-0" aria-hidden="true">{rightIcon}</span>}
    </button>
  );
}
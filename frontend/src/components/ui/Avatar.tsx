import { type ReactNode, type ReactElement, isValidElement, type ImgHTMLAttributes, cloneElement, Children } from 'react';
import { getInitials, getAvatarColor } from '../../utils/format';

export interface AvatarProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt'> {
  /** Image source URL */
  src?: string | null;
  /** Fallback name for initials */
  name?: string;
  /** Size variant */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | number;
  /** Shape variant */
  shape?: 'circle' | 'rounded' | 'square';
  /** Status indicator */
  status?: 'online' | 'offline' | 'busy' | 'live';
  /** Alt text for image */
  alt?: string;
  /** Additional className */
  className?: string;
}

/**
 * Avatar component with image fallback to initials
 */
export function Avatar({
  src,
  name,
  size = 'md',
  shape = 'circle',
  status,
  alt,
  className = '',
  ...props
}: AvatarProps) {
  const sizeClasses = {
    xs: 'w-6 h-6 text-caption-xs',
    sm: 'w-8 h-8 text-caption-sm',
    md: 'w-10 h-10 text-caption-md',
    lg: 'w-12 h-12 text-body-sm',
    xl: 'w-16 h-16 text-body-md',
    '2xl': 'w-24 h-24 text-heading-md',
  };

  const shapeClasses = {
    circle: 'rounded-full',
    rounded: 'rounded-2xl',
    square: 'rounded-none',
  };

  const sizeStyle = typeof size === 'number' ? { width: size, height: size } : undefined;

  const statusSizeClasses = {
    xs: 'w-1.5 h-1.5',
    sm: 'w-2 h-2',
    md: 'w-2.5 h-2.5',
    lg: 'w-3 h-3',
    xl: 'w-3.5 h-3.5',
    '2xl': 'w-4 h-4',
  };

  const statusColors = {
    online: 'bg-success',
    offline: 'bg-text-muted',
    busy: 'bg-error',
    live: 'bg-brand-red animate-pulse',
  };

  const statusBorder = 'border-2 border-surface';

  const showInitials = !src || src === '';

  if (showInitials && name) {
    const initials = getInitials(name);
    const bgColor = getAvatarColor(name);

    return (
      <div
        className={`relative inline-flex items-center justify-center font-medium select-none ${sizeClasses[size as keyof typeof sizeClasses] ?? ''} ${shapeClasses[shape]} ${className}`}
        style={{ ...sizeStyle, backgroundColor: bgColor } as React.CSSProperties}
        aria-label={name}
        {...props}
      >
        {initials}
        {status && (
          <span
            className={`absolute bottom-0 right-0 ${statusSizeClasses[size as keyof typeof statusSizeClasses] ?? ''} ${statusColors[status]} ${statusBorder} rounded-full`}
            aria-label={status}
          />
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative inline-flex ${shapeClasses[shape]} overflow-hidden ${className}`}
      style={sizeStyle}
      {...props}
    >
      <img
        src={src ?? undefined}
        alt={alt ?? name ?? 'Avatar'}
        className={`${sizeClasses[size as keyof typeof sizeClasses] ?? ''} w-full h-full object-cover`}
      />
      {status && (
        <span
          className={`absolute bottom-0 right-0 ${statusSizeClasses[size as keyof typeof statusSizeClasses] ?? ''} ${statusColors[status]} ${statusBorder} rounded-full`}
          aria-label={status}
        />
      )}
    </div>
  );
}

/**
 * Avatar group for stacked avatars
 */
export interface AvatarGroupProps {
  /** Maximum number of avatars to show */
  max?: number;
  /** Size variant */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  /** Avatars to display */
  children: ReactNode;
  /** Additional className */
  className?: string;
}

const sizeClasses = {
  xs: 'w-6 h-6 text-caption-xs',
  sm: 'w-8 h-8 text-caption-sm',
  md: 'w-10 h-10 text-caption-md',
  lg: 'w-12 h-12 text-body-sm',
  xl: 'w-16 h-16 text-body-md',
  '2xl': 'w-24 h-24 text-heading-md',
};

const shapeClasses = {
  circle: 'rounded-full',
  rounded: 'rounded-2xl',
  square: 'rounded-none',
};

const overlapClasses = {
  xs: '-space-x-1',
  sm: '-space-x-1.5',
  md: '-space-x-2',
  lg: '-space-x-2.5',
  xl: '-space-x-3',
  '2xl': '-space-x-4',
};

export function AvatarGroup({ max = 5, size = 'md', children, className = '' }: AvatarGroupProps) {
  const childArray = Children.toArray(children).filter(
    (child): child is ReactElement<{ className?: string }> => isValidElement(child)
  );
  const visibleChildren = childArray.slice(0, max);
  const remainingCount = childArray.length - max;

  return (
    <div className={`flex ${overlapClasses[size]} ${className}`} role="group" aria-label={`${childArray.length} people`}>
      {visibleChildren.map((child, index) =>
        cloneElement(child, {
          key: child.key ?? index,
          className: `ring-2 ring-surface ${child.props.className ?? ''}`,
        })
      )}
      {remainingCount > 0 && (
        <div
          className={`${sizeClasses[size]} ${shapeClasses.circle} bg-surface-high border-2 border-surface flex items-center justify-center text-caption-sm text-text-secondary font-medium`}
          aria-label={`${remainingCount} more`}
        >
          +{remainingCount}
        </div>
      )}
    </div>
  );
}
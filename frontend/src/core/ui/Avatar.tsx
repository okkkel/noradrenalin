import { type ReactNode, type ReactElement, isValidElement, type ImgHTMLAttributes, cloneElement, Children } from 'react';
import { getInitials, getAvatarColor } from '../utils/format';

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';

export interface AvatarProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt'> {
  /** Image source URL */
  src?: string | null;
  /** Fallback name for initials */
  name?: string;
  /** Size variant */
  size?: AvatarSize | number;
  /** Shape variant */
  shape?: 'circle' | 'rounded' | 'square';
  /** Status indicator */
  status?: 'online' | 'offline' | 'busy' | 'live';
  /** Alt text for image */
  alt?: string;
  /** Additional className */
  className?: string;
}

/** Static size modifiers, shared with `AvatarGroup`. */
const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: 'avatar--xs',
  sm: 'avatar--sm',
  md: 'avatar--md',
  lg: 'avatar--lg',
  xl: 'avatar--xl',
  '2xl': 'avatar--2xl',
};

/**
 * Avatar component with image fallback to initials (single source of truth).
 *
 * Sizes, shapes and the status dot live in the `.avatar*` classes of
 * `src/index.css`; only the per-name fallback colour stays inline (it is
 * data-driven, not a design token).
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
  const isNumberSize = typeof size === 'number';
  const sizeClass = isNumberSize ? '' : SIZE_CLASSES[size];
  const sizeStyle = isNumberSize ? { width: size, height: size } : undefined;

  const classes = ['avatar', sizeClass, `avatar--${shape}`, className].filter(Boolean).join(' ');

  const statusElement = status && (
    <span
      className={`avatar__status avatar__status--${size} avatar__status--${status}`}
      aria-label={status}
    />
  );

  const showInitials = !src || src === '';

  if (showInitials && name) {
    const initials = getInitials(name);
    const bgColor = getAvatarColor(name);

    return (
      <div
        className={classes}
        style={{ ...sizeStyle, backgroundColor: bgColor } as React.CSSProperties}
        aria-label={name}
        {...props}
      >
        {initials}
        {statusElement}
      </div>
    );
  }

  return (
    <div className={classes} style={sizeStyle} {...props}>
      <img
        src={src ?? undefined}
        alt={alt ?? name ?? 'Avatar'}
        className="avatar__img"
      />
      {statusElement}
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
  size?: AvatarSize;
  /** Avatars to display */
  children: ReactNode;
  /** Additional className */
  className?: string;
}

export function AvatarGroup({ max = 5, size = 'md', children, className = '' }: AvatarGroupProps) {
  const childArray = Children.toArray(children).filter(
    (child): child is ReactElement<{ className?: string }> => isValidElement(child)
  );
  const visibleChildren = childArray.slice(0, max);
  const remainingCount = childArray.length - max;

  return (
    <div className={`avatar-group avatar-group--${size} ${className}`.trim()} role="group" aria-label={`${childArray.length} people`}>
      {visibleChildren.map((child, index) =>
        cloneElement(child, {
          key: child.key ?? index,
          className: `avatar-group__item ${child.props.className ?? ''}`,
        })
      )}
      {remainingCount > 0 && (
        <div
          className={`avatar avatar-group__more ${SIZE_CLASSES[size]}`}
          aria-label={`${remainingCount} more`}
        >
          +{remainingCount}
        </div>
      )}
    </div>
  );
}

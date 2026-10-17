import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { Icon } from './Icon';

export interface VideoCardProps {
  /** Router target; renders the card as an interactive `Link`. */
  to?: string;
  /** Click handler; renders the card as an interactive `button` when no `to` is set. */
  onClick?: () => void;
  /** Accessible name of the interactive card (recommended for button cards). */
  ariaLabel?: string;
  /** Media node filling the thumb area (paused player, `<img>`, …). */
  thumbnail?: ReactNode;
  /** Thumb aspect: `video` = 9:16 (default), `card` = 3:4 (legacy grid). */
  thumbAspect?: 'video' | 'card';
  /** Top-left badge slot (e.g. `<OverlayBadge position="top-left" tone="tag">`). */
  badgeTopLeft?: ReactNode;
  /** Top-right badge slot (e.g. LIVE). */
  badgeTopRight?: ReactNode;
  /** Bottom-left badge slot (e.g. counted views overlay). */
  badgeBottomLeft?: ReactNode;
  /** Bottom-right badge slot (e.g. duration). */
  badgeBottomRight?: ReactNode;
  /** Hover/focus hint: centered play icon over a scrim. */
  playOverlay?: boolean;
  /** Slight lift on hover (legacy grid cards). */
  lift?: boolean;
  /** Card title (single-line, truncated). */
  title: string;
  /** Creator handle below the title (e.g. `@jane`). */
  handle?: string;
  /** Left slot of the meta row (e.g. `<CountBadge>`). */
  views?: ReactNode;
  /** Right slot of the meta row (e.g. a hashtag). */
  metaEnd?: ReactNode;
  /** Wrapper classes (layout only). */
  className?: string;
}

/**
 * Generic video thumbnail card (profile/discover grid) — pure presentation,
 * no data fetching. Layout, thumb aspect and meta styling live in the
 * `.video-card*` classes of `src/index.css`; overlay slots are filled with
 * `OverlayBadge`/`CountBadge` from `core/ui`.
 */
export function VideoCard({
  to,
  onClick,
  ariaLabel,
  thumbnail,
  thumbAspect = 'video',
  badgeTopLeft,
  badgeTopRight,
  badgeBottomLeft,
  badgeBottomRight,
  playOverlay = false,
  lift = false,
  title,
  handle,
  views,
  metaEnd,
  className = '',
}: VideoCardProps) {
  const isInteractive = Boolean(to || onClick);

  const rootClass = [
    'video-card',
    isInteractive ? 'video-card--interactive' : '',
    lift ? 'video-card--lift' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      <div className={`video-card__thumb video-card__thumb--${thumbAspect}`}>
        {thumbnail}
        {badgeTopLeft}
        {badgeTopRight}
        {badgeBottomLeft}
        {badgeBottomRight}
        {playOverlay && (
          <span className="video-card__overlay" aria-hidden="true">
            <Icon name="play_circle" size={36} className="text-text-primary" />
          </span>
        )}
      </div>
      <div className="video-card__body">
        <strong className="video-card__title">{title}</strong>
        {handle && <span className="video-card__handle">{handle}</span>}
        {(views || metaEnd) && (
          <div className="video-card__meta">
            <span className="video-card__views">{views}</span>
            {metaEnd}
          </div>
        )}
      </div>
    </>
  );

  if (to) {
    return (
      <Link to={to} className={rootClass} aria-label={ariaLabel}>
        {content}
      </Link>
    );
  }

  if (onClick) {
    return (
      <button type="button" className={rootClass} onClick={onClick} aria-label={ariaLabel}>
        {content}
      </button>
    );
  }

  return <div className={rootClass}>{content}</div>;
}

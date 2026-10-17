/**
 * Bottom-left account block of the sidebar: a chip with two separate click
 * areas (wave 2, reworked in the profile wave).
 *
 * - The avatar/name area links to the own profile (`/profile`).
 * - The chevron toggle opens a drop-up popover with "Settings" and "Log out".
 *
 * The two controls are siblings (no nested buttons). The popover closes on
 * outside click/Escape; the toggle carries `aria-haspopup="menu"`,
 * `aria-expanded` and `aria-controls`. The second line shows `@username`,
 * falling back to the (truncated) email when no username is set. User and
 * logout come from the auth context; the chip styling lives in the
 * `.usermenu*`/`.dropdown*` classes of `src/index.css`.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../auth/context/AuthContext';
import { useTranslation } from '../i18n';
import { useNavigation } from '../navigation/NavigationContext';
import { Avatar, Icon } from '../ui';

export interface UserMenuProps {
  className?: string;
}

export function UserMenu({ className = '' }: UserMenuProps) {
  const { currentUser, logout } = useAuth();
  const { navigateToSidebar } = useNavigation();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = useCallback(() => setOpen(false), []);

  // Close on Escape and on any click outside the chip/popover.
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
      }
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        close();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, close]);

  if (!currentUser) return null;

  // Second line: `@username` when set, else the email (truncated via CSS).
  const secondary = currentUser.username ? `@${currentUser.username}` : currentUser.email;

  const openSettings = () => {
    close();
    navigateToSidebar('/settings');
  };

  const handleLogout = () => {
    close();
    logout();
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="usermenu__row">
        <Link className="usermenu__profile" to="/profile" onClick={close}>
          <Avatar src={currentUser.avatarUrl} name={currentUser.displayName} size="md" />
          <span className="usermenu__meta">
            <strong className="usermenu__name">{currentUser.displayName}</strong>
            {secondary && <small className="usermenu__sub">{secondary}</small>}
          </span>
        </Link>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={menuId}
          aria-label={t('usermenu.a11y.toggle')}
          onClick={() => setOpen((value) => !value)}
          className="icon-btn icon-btn--sm usermenu__toggle"
        >
          <Icon name="expand_more" className="usermenu__chevron" />
        </button>
      </div>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={t('usermenu.a11y.menu')}
          className="dropdown__menu dropdown__menu--up dropdown__menu--inset"
        >
          <button
            type="button"
            role="menuitem"
            onClick={openSettings}
            className="dropdown__item"
          >
            <span className="dropdown__item-icon" aria-hidden="true">
              <Icon name="settings" />
            </span>
            {t('usermenu.settings')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={handleLogout}
            className="dropdown__item dropdown__item--danger"
          >
            <span className="dropdown__item-icon" aria-hidden="true">
              <Icon name="logout" />
            </span>
            {t('usermenu.logout')}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Bottom-left account block of the sidebar: an avatar chip that opens a
 * popover with "Settings" and "Log out" (wave 2).
 *
 * Props are frozen (`{ className? }`, wave-2 CONTRACTS.md addendum). The
 * popover opens upward, closes on outside click/Escape and is keyboard
 * accessible (`aria-haspopup`/`aria-expanded`). User and logout come from the
 * auth context.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '../auth/context/AuthContext';
import { useTranslation } from '../i18n';
import { useNavigation } from '../navigation/NavigationContext';
import { Avatar } from '../ui';

export interface UserMenuProps {
  className?: string;
}

export function UserMenu({ className = '' }: UserMenuProps) {
  const { currentUser, logout } = useAuth();
  const { navigateToSidebar } = useNavigation();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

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
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-surface-hover transition-colors"
      >
        <Avatar src={currentUser.avatarUrl} name={currentUser.displayName} size="md" />
        <div className="flex-1 min-w-0 flex flex-col items-start">
          <strong className="text-body-sm text-text-primary truncate max-w-full">
            {currentUser.displayName}
          </strong>
          {currentUser.username && (
            <small className="text-caption-sm text-text-secondary truncate max-w-full">
              @{currentUser.username}
            </small>
          )}
        </div>
        <span className="material-symbols-outlined text-icon-md text-text-secondary" aria-hidden="true">
          {open ? 'expand_more' : 'expand_less'}
        </span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('usermenu.a11y.menu')}
          className="absolute bottom-full left-3 right-3 mb-2 z-dropdown overflow-hidden rounded-modal border border-hairline bg-surface-raised animate-scale-in"
        >
          <button
            type="button"
            role="menuitem"
            onClick={openSettings}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-body-sm text-text-primary hover:bg-surface-hover transition-colors"
          >
            <span className="material-symbols-outlined text-icon-md text-text-secondary" aria-hidden="true">
              settings
            </span>
            {t('usermenu.settings')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-2.5 text-body-sm text-text-primary hover:bg-error/10 hover:text-error transition-colors"
          >
            <span className="material-symbols-outlined text-icon-md text-text-secondary" aria-hidden="true">
              logout
            </span>
            {t('usermenu.logout')}
          </button>
        </div>
      )}
    </div>
  );
}

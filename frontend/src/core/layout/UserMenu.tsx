/**
 * Bottom-left account block of the sidebar: profile link, settings entry and
 * logout (foundation stub with the exact pre-wave-2 Sidebar markup; only the
 * logout label changed from "Sign out" to "Log out").
 *
 * Props are frozen (`{ className? }`, wave-2 CONTRACTS.md addendum); agent C2
 * replaces the body with a dropdown/popover. User and logout come from the
 * auth context so the signature stays stable.
 */

import { NavLink } from 'react-router-dom';

import { useAuth } from '../auth/context/AuthContext';
import { useNavigation } from '../navigation/NavigationContext';
import { Avatar } from '../ui';

export interface UserMenuProps {
  className?: string;
}

export function UserMenu({ className = '' }: UserMenuProps) {
  const { currentUser, logout } = useAuth();
  const { navigateToSidebar } = useNavigation();

  if (!currentUser) return null;

  return (
    <div className={className}>
      <NavLink
        className="flex items-center gap-3 p-2 rounded-lg hover:bg-surface-hover transition-colors"
        to="/profile"
        onClick={() => navigateToSidebar('/profile')}
      >
        <Avatar
          src={currentUser.avatarUrl}
          name={currentUser.displayName}
          size="md"
        />
        <div className="flex-1 min-w-0 flex flex-col">
          <strong className="text-body-sm text-text-primary truncate">{currentUser.displayName}</strong>
          {currentUser.username && <small className="text-caption-sm text-text-secondary">@{currentUser.username}</small>}
        </div>
      </NavLink>
      <NavLink
        aria-label="Settings"
        className="mt-2 flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-body-sm text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
        to="/settings"
        onClick={() => navigateToSidebar('/settings')}
      >
        <span className="material-symbols-outlined">settings</span>
        Settings
      </NavLink>
      <button
        onClick={logout}
        className="mt-2 w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-body-sm text-text-secondary hover:text-error hover:bg-error/10 transition-colors"
        type="button"
      >
        <span className="material-symbols-outlined">logout</span>
        Log out
      </button>
    </div>
  );
}

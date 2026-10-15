import { NavLink, useLocation } from 'react-router-dom';
import { useNavigation } from '../context/NavigationContext';
import type { UserProfile } from '../features/auth/types/auth.types';
import { Avatar } from './ui';

interface SidebarProps {
  user: UserProfile;
  onLogout: () => void;
}

const navigation = [
  { to: '/for-you', label: 'For You', icon: 'play_circle', feedTab: 'foryou' as const },
  { to: '/following', label: 'Following', icon: 'group', feedTab: 'following' as const },
  { to: '/live', label: 'Live', icon: 'sensors', live: true },
  { to: '/discover', label: 'Discover', icon: 'explore' },
  { to: '/friends', label: 'Friends', icon: 'person_pin_circle' },
  { to: '/messages', label: 'Messages', icon: 'chat_bubble', badge: '3' },
  { to: '/notifications', label: 'Notifications', icon: 'notifications' },
];

export function Sidebar({ user, onLogout }: SidebarProps) {
  const { activeFeedTab, navigateToFeed, navigateToSidebar } = useNavigation();
  const location = useLocation();

  // Helper to check if a nav item is active
  const isActiveRoute = (route: string) => {
    if (route === '/for-you' || route === '/following') {
      return (route === '/for-you' && activeFeedTab === 'foryou') ||
        (route === '/following' && activeFeedTab === 'following');
    }
    return location.pathname === route;
  };

  return (
    <aside className="fixed z-50 inset-y-0 left-0 w-sidebar bg-surface-low border-r border-border-subtle flex flex-col">
      <div className="flex-1 flex flex-col gap-4 p-3 overflow-y-auto custom-scroll">
        <NavLink className="text-display-md text-text-primary font-normal px-2" to="/for-you" onClick={() => navigateToFeed('foryou')}>
          swipe
        </NavLink>
        <label className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 material-symbols-outlined text-text-secondary">search</span>
          <input
            aria-label="Search"
            placeholder="Search"
            type="search"
            className="w-full h-9 pl-10 pr-3 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-xl focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent placeholder:text-text-secondary"
          />
        </label>
        <nav className="flex flex-col gap-1" aria-label="Primary navigation">
          {navigation.map((item) => {
            const isActive = isActiveRoute(item.to);

            return (
              <NavLink
                className={`flex items-center justify-between min-h-9.5 px-3 rounded-lg text-body-sm transition-colors ${
                  isActive
                    ? 'bg-surface-elevated text-text-primary font-medium'
                    : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                }`}
                key={item.to}
                to={item.to}
                onClick={() => {
                  if (item.feedTab) {
                    navigateToFeed(item.feedTab);
                  } else {
                    navigateToSidebar(item.to);
                  }
                }}
              >
                <span className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-icon-lg">{item.icon}</span>
                  {item.label}
                </span>
                {item.live && (
                  <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" aria-hidden="true" />
                )}
                {item.badge && (
                  <span className="px-1.5 py-0.5 text-caption-xs font-semibold text-text-inverse bg-primary rounded-full">
                    {item.badge}
                  </span>
                )}
                {isActive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-primary ml-auto" aria-hidden="true" />
                )}
              </NavLink>
            );
          })}
        </nav>
        <div className="h-px bg-border-subtle mx-1 my-1" />
        <NavLink
          className="flex items-center justify-center gap-2 min-h-9.5 px-3 border border-primary rounded-lg text-body-sm font-medium text-primary bg-primary-muted hover:bg-primary-muted-hover transition-colors"
          to="/upload"
          onClick={() => navigateToSidebar('/upload')}
        >
          <span className="material-symbols-outlined">add</span>
          Upload
        </NavLink>
      </div>
      <div className="p-3 border-t border-border-subtle">
        <NavLink
          className="flex items-center gap-3 p-2 rounded-lg hover:bg-surface-hover transition-colors"
          to="/profile"
          onClick={() => navigateToSidebar('/profile')}
        >
          <Avatar
            src={user.avatarUrl}
            name={user.displayName}
            size="md"
          />
          <div className="flex-1 min-w-0 flex flex-col">
            <strong className="text-body-sm text-text-primary truncate">{user.displayName}</strong>
            {user.username && <small className="text-caption-sm text-text-secondary">@{user.username}</small>}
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
          onClick={onLogout}
          className="mt-2 w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-body-sm text-text-secondary hover:text-error hover:bg-error/10 transition-colors"
          type="button"
        >
          <span className="material-symbols-outlined">logout</span>
          Sign out
        </button>
      </div>
    </aside>
  );
}
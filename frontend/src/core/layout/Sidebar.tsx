import { NavLink, useLocation } from 'react-router-dom';
import { useNavigation } from '../navigation/NavigationContext';
import { NavBadge } from '../../features/chat/components/NavBadge';
import { UserMenu } from './UserMenu';

const navigation = [
  { to: '/for-you', label: 'For You', icon: 'play_circle', feedTab: 'foryou' as const },
  { to: '/following', label: 'Following', icon: 'group', feedTab: 'following' as const },
  { to: '/live', label: 'Live', icon: 'sensors', live: true },
  { to: '/discover', label: 'Discover', icon: 'explore' },
  { to: '/friends', label: 'Friends', icon: 'person_pin_circle' },
  { to: '/messages', label: 'Messages', icon: 'chat_bubble' },
  { to: '/notifications', label: 'Notifications', icon: 'notifications' },
];

export function Sidebar() {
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
                {item.to === '/messages' && <NavBadge />}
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
      <UserMenu className="p-3 border-t border-border-subtle" />
    </aside>
  );
}

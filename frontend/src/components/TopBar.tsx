import { Link, useLocation } from 'react-router-dom';
import { useNavigation } from '../context/NavigationContext';
import { Avatar } from './ui';
import type { UserProfile } from '../features/auth/types/auth.types';

interface TopBarProps {
  /** Page title shown on the left. */
  title: string;
  /** Currently signed-in user. */
  user: UserProfile;
}

/** Class names for a feed tab button. */
function tabClass(active: boolean): string {
  return `relative flex h-full items-center px-1 text-body-sm transition-colors ${
    active ? 'text-text-primary font-medium' : 'text-text-secondary hover:text-text-primary'
  }`;
}

export function TopBar({ title, user }: TopBarProps) {
  const { activeFeedTab, navigateToFeed } = useNavigation();
  const location = useLocation();

  const isFollowingActive = location.pathname === '/following' || activeFeedTab === 'following';
  const isForYouActive = location.pathname === '/for-you' || activeFeedTab === 'foryou';

  return (
    <header className="fixed top-0 left-sidebar right-0 z-40 flex h-topbar items-center gap-4 border-b border-border-subtle bg-surface/80 px-4 backdrop-blur-lg">
      <span className="text-body-md font-semibold text-text-primary">{title}</span>
      <nav aria-label="Feed selection" className="flex h-full flex-1 items-center justify-center gap-6" role="tablist">
        <button
          aria-selected={isFollowingActive}
          className={tabClass(isFollowingActive)}
          onClick={() => navigateToFeed('following')}
          role="tab"
          type="button"
        >
          Following
          {isFollowingActive && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-primary" aria-hidden="true" />
          )}
        </button>
        <button
          aria-selected={isForYouActive}
          className={tabClass(isForYouActive)}
          onClick={() => navigateToFeed('foryou')}
          role="tab"
          type="button"
        >
          For You
          {isForYouActive && (
            <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-primary" aria-hidden="true" />
          )}
        </button>
      </nav>
      <Link aria-label="Profile" to="/profile">
        <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
      </Link>
    </header>
  );
}

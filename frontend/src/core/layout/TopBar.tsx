import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from '../i18n';
import { useNavigation, type FeedTab } from '../navigation/NavigationContext';
import { Avatar } from '../ui';
import type { UserProfile } from '../auth/types/auth.types';

interface TopBarProps {
  /** Page title shown on the left. */
  title: string;
  /** Currently signed-in user. */
  user: UserProfile;
}

/** The feed routes that show the Following / For You tab strip. */
const FEED_ROUTES = ['/for-you', '/following'] as const;

/** Tab order in the bar (Following first, mirroring the reference design). */
const FEED_TABS: ReadonlyArray<{ tab: FeedTab; labelKey: string }> = [
  { tab: 'following', labelKey: 'nav.following' },
  { tab: 'foryou', labelKey: 'nav.for_you' },
];

/** Class names for a feed tab button. */
function tabClass(active: boolean): string {
  return `relative flex h-full items-center px-1 text-body-sm transition-colors ${
    active ? 'text-text-primary font-medium' : 'text-text-secondary hover:text-text-primary'
  }`;
}

/**
 * Global top bar.
 *
 * The tab strip renders **only** on `/for-you` and `/following`; every other
 * route shows the page title without tabs. The active tab is derived from the
 * router location — never from mirrored state — so it can not desynchronise
 * with the sidebar or the browser back button.
 */
export function TopBar({ title, user }: TopBarProps) {
  const { navigateToFeed } = useNavigation();
  const location = useLocation();
  const { t } = useTranslation();

  const isFeedRoute = (FEED_ROUTES as readonly string[]).includes(location.pathname);
  const activeTab: FeedTab = location.pathname === '/following' ? 'following' : 'foryou';

  return (
    <header className="fixed top-0 left-sidebar right-0 z-40 flex h-topbar items-center gap-4 border-b border-border-subtle bg-surface/80 px-4 backdrop-blur-lg">
      <span className="text-body-md font-semibold text-text-primary">{title}</span>
      {isFeedRoute ? (
        <nav
          aria-label={t('topbar.a11y.feed_selection')}
          className="flex h-full flex-1 items-center justify-center gap-6"
          role="tablist"
        >
          {FEED_TABS.map(({ tab, labelKey }) => {
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                aria-selected={active}
                className={tabClass(active)}
                onClick={() => navigateToFeed(tab)}
                role="tab"
                type="button"
              >
                {t(labelKey)}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-0.5 animate-fade-in rounded-full bg-primary"
                  />
                )}
              </button>
            );
          })}
        </nav>
      ) : (
        <div className="flex-1" />
      )}
      <Link aria-label={t('topbar.a11y.profile')} to="/profile">
        <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
      </Link>
    </header>
  );
}

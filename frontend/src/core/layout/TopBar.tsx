import { useLocation } from 'react-router-dom';
import { useTranslation } from '../i18n';
import { Icon } from '../ui';
import { useNavigation, type FeedTab } from '../navigation/NavigationContext';

interface TopBarProps {
  /** Page title shown on the left. */
  title: string;
  /** Mobile drawer state (drives `aria-expanded`). */
  menuOpen?: boolean;
  /** Opens the mobile navigation drawer. */
  onMenuClick?: () => void;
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

function resolveMetaKey(pathname: string): string | null {
  if (pathname.startsWith('/discover')) return 'topbar.meta.discover';
  if (pathname.startsWith('/live')) return 'topbar.meta.live';
  return null;
}

/**
 * Global top bar.
 *
 * The tab strip renders **only** on `/for-you` and `/following`; every other
 * route shows the page title without tabs. The active tab is derived from the
 * router location — never from mirrored state — so it can not desynchronise
 * with the sidebar or the browser back button.
 */
export function TopBar({ title, menuOpen = false, onMenuClick }: TopBarProps) {
  const { navigateToFeed } = useNavigation();
  const location = useLocation();
  const { t } = useTranslation();

  const isFeedRoute = (FEED_ROUTES as readonly string[]).includes(location.pathname);
  const activeTab: FeedTab = location.pathname === '/following' ? 'following' : 'foryou';
  const metaKey = resolveMetaKey(location.pathname);

  return (
    <header className="fixed left-0 right-0 top-0 z-40 flex h-topbar items-center gap-2 border-b border-border-subtle bg-surface px-3 sm:gap-4 sm:px-4 lg:left-sidebar">
      <button
        aria-controls="app-sidebar"
        aria-expanded={menuOpen}
        aria-label={t('nav.open_menu')}
        className="icon-btn icon-btn--sm lg:hidden"
        onClick={onMenuClick}
        type="button"
      >
        <Icon name="menu" />
      </button>

      <span
        className={`min-w-0 truncate text-body-md font-semibold text-text-primary ${
          isFeedRoute ? 'hidden sm:inline' : ''
        }`}
      >
        {title}
      </span>
      {isFeedRoute ? (
        <nav
          aria-label={t('topbar.a11y.feed_selection')}
          className="flex h-full min-w-0 flex-1 items-center justify-center gap-4 sm:gap-6"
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
      {metaKey && (
        <span className="hidden text-caption-md font-medium text-text-secondary sm:inline">
          {t(metaKey)}
        </span>
      )}
    </header>
  );
}

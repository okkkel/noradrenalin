import type { BottomNavTab } from '../../constants/routes';

interface BottomNavProps {
  activeTab?: BottomNavTab;
}

/**
 * App-wide bottom navigation (Discover, Feed, Create, Friends, Profile).
 */
export function BottomNav({ activeTab = 'forYou' }: BottomNavProps) {
  const isActive = (tab: BottomNavTab) => activeTab === tab;

  const navItems = [
    {
      key: 'discover' as const,
      label: 'Discover',
      icon: (
        <svg className="w-5 h-5 stroke-current stroke-2 fill-none" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="10" />
          <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
        </svg>
      ),
    },
    {
      key: 'forYou' as const,
      label: 'Feed',
      icon: (
        <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
          <path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" />
        </svg>
      ),
    },
    {
      key: 'upload' as const,
      label: 'Create',
      icon: (
        <svg className="w-6 h-6 stroke-current stroke-2.5 fill-none" viewBox="0 0 24 24">
          <line x1="12" x2="12" y1="5" y2="19" />
          <line x1="5" x2="19" y1="12" y2="12" />
        </svg>
      ),
      isAction: true,
    },
    {
      key: 'friends' as const,
      label: 'Friends',
      icon: (
        <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
          <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" />
        </svg>
      ),
    },
    {
      key: 'profile' as const,
      label: 'Profile',
      icon: (
        <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
          <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
        </svg>
      ),
    },
  ];

  return (
    <footer
      className="w-full h-14 px-3 flex items-center justify-around bg-surface border-t border-border-subtle"
      data-purpose="tab-bar-navigation"
    >
      {navItems.map((item) => {
        const active = isActive(item.key);
        if ('isAction' in item && item.isAction) {
          return (
            <div key={item.key} className="flex items-center justify-center w-14">
              <button
                aria-label={item.label}
                className="w-10 h-10 bg-primary rounded-lg flex items-center justify-center text-text-inverse active:scale-95 transition-transform"
                type="button"
              >
                {item.icon}
              </button>
            </div>
          );
        }
        return (
          <button
            key={item.key}
            className={`flex flex-col items-center justify-center gap-1 w-14 transition-colors ${
              active ? 'text-primary' : 'text-text-secondary hover:text-text-primary'
            }`}
            type="button"
          >
            {item.icon}
            <span className={`text-caption-xs tracking-tight ${active ? 'font-bold' : 'font-medium'}`}>
              {item.label}
            </span>
          </button>
        );
      })}
    </footer>
  );
}
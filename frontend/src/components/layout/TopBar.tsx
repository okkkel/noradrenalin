import type { ReactNode } from 'react';

export type FeedTab = 'following' | 'foryou';

interface TopBarProps {
  activeTab: FeedTab;
  onTabChange: (tab: FeedTab) => void;
  /** Optional left slot (for example, a video counter). */
  leftSlot?: ReactNode;
  onLogout: () => void;
}

/**
 * Feed top banner: status bar, segmented control (Following / For You), and search.
 */
export function TopBar({ activeTab, onTabChange, leftSlot, onLogout }: TopBarProps) {
  return (
    <header className="relative z-20 w-full pt-3 px-4 flex flex-col gap-2" data-purpose="top-navigation-area">
      <div
        className="w-full flex items-center justify-between text-text-primary text-caption-sm font-semibold px-2"
        data-purpose="ios-statusbar"
      >
        <span className="tracking-tight">09:41</span>
        <div className="flex items-center space-x-2">
          <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24" aria-hidden>
            <path d="M12 3c-4.97 0-9 4.03-9 9 0 2.12.74 4.07 1.97 5.61L4.35 19.4c-.39.39-.39 1.02 0 1.41.39.39 1.02.39 1.41 0l1.9-1.9C9.36 19.66 10.63 20 12 20c4.97 0 9-4.03 9-9s-4.03-9-9-9zm0 2c3.87 0 7 3.13 7 7 0 1.62-.56 3.11-1.5 4.31l-9.81-9.81C8.89 5.56 10.38 5 12 5zm-5.5 4.69l7.81 7.81C13.11 18.44 12.58 18.5 12 18.5c-3.87 0-7-3.13-7-7 0-.58.06-1.11.19-1.63z" />
          </svg>
          <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24" aria-hidden>
            <path d="M12 4C7.31 4 3.07 5.9 0 8.98L12 21 24 8.98A16.88 16.88 0 0 0 12 4zm0 3c3.78 0 7.22 1.47 9.8 3.88L12 18.82 2.2 10.88C4.78 8.47 8.22 7 12 7z" />
          </svg>
          <div className="w-5 h-2.5 border border-text-primary rounded-sm p-0.5 flex items-center">
            <div className="h-full bg-text-primary w-3" />
          </div>
        </div>
      </div>

      <div className="w-full flex items-center justify-between mt-1">
        <div className="w-9 h-9 flex items-center justify-center text-text-secondary text-caption-xs font-mono">
          {leftSlot ?? null}
        </div>

        <nav aria-label="Feed selection" className="flex items-center space-x-6 text-body-sm font-bold tracking-normal">
          <button
            onClick={() => onTabChange('following')}
            className={`transition-colors py-1 ${activeTab === 'following' ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary'}`}
            data-purpose="tab-following"
            type="button"
          >
            Following
            {activeTab === 'following' && <span className="block w-5 h-0.5 bg-primary mx-auto mt-1 rounded-full" />}
          </button>
          <button
            onClick={() => onTabChange('foryou')}
            className={`transition-colors py-1 ${activeTab === 'foryou' ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary'}`}
            data-purpose="tab-foryou"
            type="button"
          >
            For You
            {activeTab === 'foryou' && <span className="block w-5 h-0.5 bg-primary mx-auto mt-1 rounded-full" />}
          </button>
        </nav>

        <div className="flex items-center gap-1">
          <button
            aria-label="Search"
            className="w-9 h-9 flex items-center justify-center text-text-primary hover:text-primary transition-colors"
            data-purpose="search-button"
            type="button"
          >
            <svg className="w-6 h-6 stroke-current stroke-2 fill-none" viewBox="0 0 24 24">
              <circle cx="11" cy="11" r="7" />
              <line strokeLinecap="round" x1="16.5" x2="21" y1="16.5" y2="21" />
            </svg>
          </button>
          <button
            aria-label="Log out"
            className="w-9 h-9 flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors"
            onClick={onLogout}
            type="button"
          >
            <svg className="w-5 h-5 stroke-current stroke-2 fill-none" viewBox="0 0 24 24">
              <path d="M10 17l5-5-5-5" />
              <path d="M15 12H3" />
              <path d="M21 19V5a2 2 0 0 0-2-2h-6" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
}
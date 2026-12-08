import { useState, type ChangeEvent, type FormEvent } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { NavBadge } from '../../features/chat/components/NavBadge';
import { NotificationsBadge } from '../../features/notifications/components/NotificationsBadge';
import { useTranslation } from '../i18n';
import { Icon } from '../ui';
import { UserMenu } from './UserMenu';

const navigation = [
  { to: '/for-you', labelKey: 'nav.for_you', icon: 'play_circle' },
  { to: '/following', labelKey: 'nav.following', icon: 'group' },
  { to: '/live', labelKey: 'nav.live', icon: 'sensors', live: true },
  { to: '/discover', labelKey: 'nav.discover', icon: 'explore' },
  { to: '/friends', labelKey: 'nav.friends', icon: 'person_pin_circle' },
  { to: '/messages', labelKey: 'nav.messages', icon: 'chat_bubble' },
  { to: '/notifications', labelKey: 'nav.notifications', icon: 'notifications' },
];

function navItemClass(isActive: boolean): string {
  return `flex items-center justify-between min-h-9.5 px-3 rounded-lg text-body-sm transition-colors ${
    isActive
      ? 'bg-surface-elevated text-text-primary font-medium'
      : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
  }`;
}

/**
 * Left navigation column.
 *
 * Active states come exclusively from the router location (`NavLink`), so the
 * sidebar and the top-bar tabs can never disagree. The search field navigates
 * to `/discover?q=…` on submit.
 */
export function Sidebar() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [search, setSearch] = useState('');

  const handleSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSearch(event.target.value);
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = search.trim();
    if (!query) return;
    navigate(`/discover?q=${encodeURIComponent(query)}`);
  };

  return (
    <aside className="fixed z-50 inset-y-0 left-0 w-sidebar bg-surface-low border-r border-border-subtle flex flex-col">
      <div className="flex-1 flex flex-col gap-4 p-3 overflow-y-auto custom-scroll">
        <NavLink className="text-display-md text-text-primary font-normal px-2" to="/for-you">
          swipe
        </NavLink>
        <form className="relative" onSubmit={handleSearchSubmit} role="search">
          <Icon
            name="search"
            size={18}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary"
          />
          <input
            aria-label={t('nav.search')}
            placeholder={t('nav.search')}
            type="search"
            value={search}
            onChange={handleSearchChange}
            className="w-full h-9 pl-10 pr-3 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-lg focus:border-primary focus:outline-none placeholder:text-text-secondary"
          />
        </form>
        <nav className="flex flex-col gap-1" aria-label={t('sidebar.a11y.primary_nav')}>
          {navigation.map((item) => (
            <NavLink className={({ isActive }) => navItemClass(isActive)} key={item.to} to={item.to}>
              {({ isActive }) => (
                <>
                  <span className="flex items-center gap-3">
                    <Icon name={item.icon} />
                    {t(item.labelKey)}
                  </span>
                  {item.live && (
                    <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" aria-hidden="true" />
                  )}
                  {item.to === '/messages' && <NavBadge />}
                  {item.to === '/notifications' && <NotificationsBadge />}
                  {isActive && (
                    <span className="w-1.5 h-1.5 rounded-full bg-primary ml-auto" aria-hidden="true" />
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="h-px bg-border-subtle mx-1 my-1" />
        <NavLink
          className="flex items-center justify-center gap-2 min-h-9.5 px-3 border border-primary rounded-lg text-body-sm font-medium text-primary bg-primary-muted hover:bg-primary-muted-hover transition-colors"
          to="/upload"
        >
          <Icon name="add" />
          {t('nav.upload')}
        </NavLink>
      </div>
      <UserMenu className="p-3 border-t border-border-subtle" />
    </aside>
  );
}

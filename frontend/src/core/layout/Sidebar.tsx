import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { NavBadge } from '../../features/chat/components/NavBadge';
import { NotificationsBadge } from '../../features/notifications/components/NotificationsBadge';
import { routes } from '../../constants/routes';
import { useAuth } from '../auth/context/AuthContext';
import { HexMark } from '../brand';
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
  return `flex items-center justify-between min-h-9.5 px-3 rounded-lg text-body-sm transition-colors border ${
    isActive
      ? 'bg-surface-raised border-border-subtle text-text-primary font-medium'
      : 'border-transparent text-text-secondary hover:text-text-primary hover:bg-surface-hover'
  }`;
}

/**
 * Left navigation column.
 *
 * On desktop (`lg+`) it is always visible. Below `lg` it becomes a drawer:
 * hidden by default, opened from the top-bar menu button and closed again by
 * the backdrop, Escape, the close button, or any navigation.
 *
 * Active states come exclusively from the router location (`NavLink`), so the
 * sidebar and the top-bar tabs can never disagree. The search field navigates
 * to `/discover?q=…` on submit.
 */
export interface SidebarProps {
  /** Drawer state on mobile; ignored on desktop. */
  mobileOpen?: boolean;
  /** Closes the mobile drawer (backdrop/Escape/navigation). */
  onClose?: () => void;
}

export function Sidebar({ mobileOpen = false, onClose }: SidebarProps = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { currentUser } = useAuth();
  const { t } = useTranslation();
  const [search, setSearch] = useState('');

  // A navigation always closes the mobile drawer (including settings/logout
  // flows that do not pass through the nav links below).
  useEffect(() => {
    onClose?.();
  }, [location.pathname, onClose]);

  // Escape closes the drawer without trapping focus in an off-screen nav.
  useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen, onClose]);

  const handleSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSearch(event.target.value);
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = search.trim();
    if (!query) return;
    navigate(`/discover?q=${encodeURIComponent(query)}`);
    onClose?.();
  };

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-[60] flex w-sidebar flex-col border-r border-border-subtle bg-surface-low transition-transform duration-200 ease-out lg:visible lg:translate-x-0 ${
        mobileOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'
      }`}
      id="app-sidebar"
    >
      <div className="custom-scroll flex flex-1 flex-col gap-4 overflow-y-auto p-3">
        <div className="flex items-center justify-between gap-2 px-2">
          <NavLink className="flex items-center gap-2" onClick={onClose} to="/for-you">
            <HexMark className="h-6 w-6 text-primary" />
            <span className="font-serif text-title-lg text-text-primary">Noradrenalin</span>
          </NavLink>
          <button
            aria-label={t('nav.close_menu')}
            className="icon-btn icon-btn--sm lg:hidden"
            onClick={onClose}
            type="button"
          >
            <Icon name="close" />
          </button>
        </div>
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
            className="h-9 w-full rounded-lg border border-border-default bg-surface-high py-0 pl-10 pr-3 text-body-sm text-text-primary placeholder:text-text-secondary focus:border-primary focus:outline-none"
          />
        </form>
        <nav className="flex flex-col gap-1" aria-label={t('sidebar.a11y.primary_nav')}>
          {navigation.map((item) => (
            <NavLink
              className={({ isActive }) => navItemClass(isActive)}
              key={item.to}
              onClick={onClose}
              to={item.to}
            >
              {({ isActive }) => (
                <>
                  <span className="flex items-center gap-3">
                    <Icon
                      filled={isActive || Boolean(item.live)}
                      name={item.icon}
                      className={isActive || item.live ? 'text-primary' : undefined}
                    />
                    {t(item.labelKey)}
                  </span>
                  <span className="ml-auto flex items-center gap-2">
                    {item.live && (
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />
                    )}
                    {item.to === '/messages' && <NavBadge />}
                    {item.to === '/notifications' && <NotificationsBadge />}
                    {isActive && !item.live && (
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
                    )}
                  </span>
                </>
              )}
            </NavLink>
          ))}
          {currentUser?.isAdmin && (
            <NavLink
              className={({ isActive }) => navItemClass(isActive)}
              onClick={onClose}
              to={routes.admin}
            >
              {({ isActive }) => (
                <>
                  <span className="flex items-center gap-3">
                    <Icon
                      filled={isActive}
                      name="monitoring"
                      className={isActive ? 'text-primary' : undefined}
                    />
                    {t('nav.analytics')}
                  </span>
                  {isActive && (
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
                  )}
                </>
              )}
            </NavLink>
          )}
        </nav>
        <div className="mx-1 my-1 h-px bg-border-subtle" />
        <NavLink
          className="flex min-h-9.5 items-center justify-center gap-2 rounded-lg border border-primary/40 bg-primary-container px-3 text-body-sm font-medium text-on-primary-container transition-colors hover:border-primary hover:bg-primary hover:text-on-primary"
          onClick={onClose}
          to="/upload"
        >
          <Icon name="add" />
          {t('nav.upload')}
        </NavLink>
      </div>
      <UserMenu className="border-t border-border-subtle p-3" />
    </aside>
  );
}

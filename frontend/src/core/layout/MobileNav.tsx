/**
 * Mobile bottom navigation (visible below `lg`).
 *
 * The desktop sidebar stays the full navigation (search, live, messages,
 * notifications, settings). This bar covers the five most-used destinations
 * so phones never have to open the drawer for everyday browsing. The upload
 * action is visually elevated in the middle.
 */

import { NavLink } from 'react-router-dom';

import { useTranslation } from '../i18n';
import { Icon } from '../ui';
import { routes } from '../../constants/routes';

const items = [
  { to: routes.forYou, labelKey: 'nav.for_you', icon: 'play_circle', end: true, primary: false },
  { to: routes.discover, labelKey: 'nav.discover', icon: 'explore', end: false, primary: false },
  { to: routes.upload, labelKey: 'nav.upload', icon: 'add', end: false, primary: true },
  { to: routes.friends, labelKey: 'nav.friends', icon: 'person_pin_circle', end: false, primary: false },
  { to: routes.profile, labelKey: 'nav.profile', icon: 'person', end: false, primary: false },
] as const;

export function MobileNav() {
  const { t } = useTranslation();

  return (
    <nav
      aria-label={t('bottomnav.a11y.primary_nav')}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border-subtle bg-surface-low/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
    >
      <div className="mx-auto flex h-bottom-nav w-full max-w-lg items-stretch justify-around px-2">
        {items.map((item) => {
          const { primary, ...rest } = item;
          return (
            <NavLink
              className={({ isActive }) =>
                [
                  'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-caption-xs transition-colors',
                  isActive ? 'text-primary' : 'text-text-secondary hover:text-text-primary',
                ].join(' ')
              }
              end={rest.end}
              key={rest.to}
              to={rest.to}
            >
              {({ isActive }) => (
                <>
                  {primary ? (
                    <span
                      className={[
                        'flex h-9 w-9 items-center justify-center rounded-full bg-primary text-on-primary shadow-sm transition-transform',
                        isActive ? 'scale-105' : '',
                      ].join(' ')}
                    >
                      <Icon filled name={rest.icon} size={22} />
                    </span>
                  ) : (
                    <Icon filled={isActive} name={rest.icon} size={22} />
                  )}
                  <span className="max-w-full truncate">{t(rest.labelKey)}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { apiClient } from '../../../core/api-client';
import { useAuth } from '../../../core/auth/context/AuthContext';
import { useTranslation } from '../../../core/i18n';
import { Avatar, Icon } from '../../../core/ui';
import { routes } from '../../../constants/routes';
import type { VisitorStats } from '../api/analytics';

const RANGES = [7, 30, 90] as const;
const RANGE_KEYS: Record<number, string> = {
  7: 'admin.range.7',
  30: 'admin.range.30',
  90: 'admin.range.90',
};

function formatNumber(value: number, language: string): string {
  try {
    return new Intl.NumberFormat(language).format(value);
  } catch {
    return String(value);
  }
}

function flagEmoji(code: string | null | undefined): string {
  if (!code || !/^[a-z]{2}$/i.test(code)) return '🌐';
  return String.fromCodePoint(
    ...code
      .toUpperCase()
      .split('')
      .map((character) => 0x1f1e6 + character.charCodeAt(0) - 65),
  );
}

function countryLabel(
  code: string | null | undefined,
  language: string,
  unknown: string,
): string {
  if (!code) return unknown;
  if (code === 'T1') return 'Tor';
  if (code === '??') return unknown;
  try {
    const names = new Intl.DisplayNames([language], { type: 'region' });
    return `${flagEmoji(code)} ${names.of(code) ?? code}`;
  } catch {
    return `${flagEmoji(code)} ${code}`;
  }
}

function formatDateTime(iso: string, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(language, {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function formatDay(day: string, language: string): string {
  const date = new Date(`${day}T00:00:00`);
  if (Number.isNaN(date.getTime())) return day;
  try {
    return new Intl.DateTimeFormat(language, { day: '2-digit', month: 'short' }).format(date);
  } catch {
    return day;
  }
}

interface StatCardProps {
  label: string;
  value: string;
  hint: string;
  icon: string;
  accent?: boolean;
}

function StatCard({ label, value, hint, icon, accent = false }: StatCardProps) {
  return (
    <div
      className={`card p-4 ${accent ? 'border-primary/40 bg-primary-container/40' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-label-md uppercase tracking-wide text-text-secondary">{label}</p>
        <Icon className={accent ? 'text-primary' : 'text-text-muted'} name={icon} size={20} />
      </div>
      <p className="mt-2 text-headline-md text-text-primary">{value}</p>
      <p className="mt-1 text-label-sm text-text-secondary">{hint}</p>
    </div>
  );
}

function EmptyState({ children }: { children: string }) {
  return <p className="py-6 text-center text-body-sm text-text-secondary">{children}</p>;
}

/**
 * Admin visitor dashboard (`/admin`). The API enforces the admin role; the
 * page additionally redirects non-admins so they never see a broken shell.
 */
export function AdminAnalyticsPage() {
  const { currentUser } = useAuth();
  const { t, language } = useTranslation();
  const [days, setDays] = useState<number>(30);
  const [stats, setStats] = useState<VisitorStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const tzOffsetMinutes = -new Date().getTimezoneOffset();

  useEffect(() => {
    let cancelled = false;

    void apiClient
      .get<VisitorStats>(
        `/api/admin/visitors?days=${days}&tzOffsetMinutes=${tzOffsetMinutes}`,
      )
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setStats(result.data);
        } else {
          setError(true);
        }
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [days, tzOffsetMinutes]);

  const changeRange = (range: number) => {
    if (range === days) return;
    setLoading(true);
    setError(false);
    setStats(null);
    setDays(range);
  };

  const maxDaily = useMemo(
    () => Math.max(1, ...(stats?.daily.map((day) => day.uniqueVisitors) ?? [])),
    [stats],
  );
  const maxHourly = useMemo(
    () => Math.max(1, ...(stats?.hourly.map((hour) => hour.pageViews) ?? [])),
    [stats],
  );

  // The route is reachable by URL; keep non-admins out of the dashboard.
  if (currentUser && !currentUser.isAdmin) {
    return <Navigate replace to={routes.forYou} />;
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-headline-md text-text-primary">{t('admin.title')}</h1>
          <p className="mt-1 max-w-2xl text-body-sm text-text-secondary">
            {t('admin.subtitle')}
          </p>
        </div>
        <div
          aria-label={t('admin.range.label')}
          className="flex rounded-lg border border-border-subtle bg-surface-container-low p-1"
          role="group"
        >
          {RANGES.map((range) => (
            <button
              aria-pressed={days === range}
              className={`min-h-8 rounded-md px-3 text-label-md transition-colors ${
                days === range
                  ? 'bg-primary text-on-primary'
                  : 'text-text-secondary hover:bg-surface-hover hover:text-text-primary'
              }`}
              key={range}
              onClick={() => changeRange(range)}
              type="button"
            >
              {t(RANGE_KEYS[range])}
            </button>
          ))}
        </div>
      </header>

      {loading && !stats && (
        <p className="mt-10 text-center text-body-sm text-text-secondary">
          {t('admin.loading')}
        </p>
      )}

      {error && (
        <div className="card mt-6 border-error/40 p-4 text-body-sm text-error" role="alert">
          {t('admin.error')}
        </div>
      )}

      {stats && (
        <>
          <section className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              accent
              hint={t('admin.card.page_views_today', {
                count: formatNumber(stats.totals.pageViewsToday, language),
              })}
              icon="group"
              label={t('admin.card.visitors_today')}
              value={formatNumber(stats.totals.uniqueVisitorsToday, language)}
            />
            <StatCard
              hint={t('admin.card.logged_in_range', {
                count: formatNumber(stats.totals.loggedInVisitors, language),
              })}
              icon="person_check"
              label={t('admin.card.unique')}
              value={formatNumber(stats.totals.uniqueVisitors, language)}
            />
            <StatCard
              accent
              hint={t('admin.card.online_logged_in', {
                count: formatNumber(stats.totals.loggedInOnline, language),
              })}
              icon="sensors"
              label={t('admin.card.online')}
              value={formatNumber(stats.totals.onlineNow, language)}
            />
            <StatCard
              hint={t('admin.card.page_views_today', {
                count: formatNumber(stats.totals.pageViewsToday, language),
              })}
              icon="visibility"
              label={t('admin.card.page_views')}
              value={formatNumber(stats.totals.pageViews, language)}
            />
          </section>

          <section className="card mt-4 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-title-md text-text-primary">{t('admin.chart.daily')}</h2>
                <p className="text-label-sm text-text-secondary">
                  {t('admin.chart.daily_hint')}
                </p>
              </div>
              <p className="text-label-sm text-text-muted">
                {t('admin.generated', {
                  time: formatDateTime(stats.generatedAt, language),
                })}
              </p>
            </div>

            <div
              aria-label={t('admin.chart.daily')}
              className="mt-4 flex h-36 items-end gap-[2px] sm:h-44"
              role="img"
            >
              {stats.daily.map((day) => {
                const percent = Math.round((day.uniqueVisitors / maxDaily) * 100);
                return (
                  <div
                    className="min-w-0 flex-1 rounded-t bg-primary/70 transition-colors hover:bg-primary"
                    key={day.date}
                    style={{
                      height: `${day.uniqueVisitors > 0 ? Math.max(percent, 4) : 0}%`,
                    }}
                    title={`${day.date}: ${formatNumber(day.uniqueVisitors, language)}`}
                  />
                );
              })}
            </div>
            <div className="mt-2 flex justify-between text-label-sm text-text-muted">
              <span>{formatDay(stats.daily[0]?.date ?? '', language)}</span>
              <span>{formatDay(stats.daily.at(-1)?.date ?? '', language)}</span>
            </div>
          </section>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <section className="card p-4">
              <h2 className="text-title-md text-text-primary">{t('admin.users.title')}</h2>
              <p className="text-label-sm text-text-secondary">
                {t('admin.card.online_logged_in', {
                  count: formatNumber(stats.totals.loggedInOnline, language),
                })}
              </p>
              {stats.recentUsers.length === 0 ? (
                <EmptyState>{t('admin.users.empty')}</EmptyState>
              ) : (
                <ul className="custom-scroll mt-3 max-h-96 divide-y divide-border-subtle overflow-y-auto">
                  {stats.recentUsers.map((user) => (
                    <li className="flex items-center gap-3 py-3" key={user.id}>
                      <Avatar
                        name={user.name}
                        size="sm"
                        src={user.avatarUrl}
                        status={user.online ? 'online' : undefined}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 truncate text-body-sm text-text-primary">
                          <span className="truncate">{user.name}</span>
                          {user.online && (
                            <span className="shrink-0 rounded-full bg-primary-container px-2 py-0.5 text-label-sm text-primary">
                              {t('admin.users.online')}
                            </span>
                          )}
                        </p>
                        <p className="truncate text-label-sm text-text-secondary">
                          {user.username ? `@${user.username}` : user.id}
                          {user.country
                            ? ` · ${countryLabel(user.country, language, t('admin.unknown'))}`
                            : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-right text-label-sm text-text-secondary">
                        <p>{formatDateTime(user.lastSeenAt, language)}</p>
                        <p>
                          {t('admin.users.page_views', {
                            count: formatNumber(user.pageViews, language),
                          })}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card p-4">
              <h2 className="text-title-md text-text-primary">{t('admin.countries.title')}</h2>
              {stats.countries.length === 0 ? (
                <EmptyState>{t('admin.empty')}</EmptyState>
              ) : (
                <ul className="mt-3 space-y-2">
                  {stats.countries.map((country) => (
                    <li
                      className="flex items-center justify-between gap-3 text-body-sm"
                      key={country.country}
                    >
                      <span className="min-w-0 truncate text-text-primary">
                        {countryLabel(country.country, language, t('admin.unknown'))}
                      </span>
                      <span className="shrink-0 text-label-sm text-text-secondary">
                        {formatNumber(country.uniqueVisitors, language)} ·{' '}
                        {formatNumber(country.pageViews, language)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card p-4">
              <h2 className="text-title-md text-text-primary">{t('admin.paths.title')}</h2>
              {stats.paths.length === 0 ? (
                <EmptyState>{t('admin.empty')}</EmptyState>
              ) : (
                <ul className="mt-3 space-y-2">
                  {stats.paths.map((path) => (
                    <li
                      className="flex items-center justify-between gap-3 text-body-sm"
                      key={path.path}
                    >
                      <span className="min-w-0 truncate text-text-primary" dir="ltr">
                        {path.path}
                      </span>
                      <span className="shrink-0 text-label-sm text-text-secondary">
                        {formatNumber(path.pageViews, language)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card p-4">
              <h2 className="text-title-md text-text-primary">{t('admin.referrers.title')}</h2>
              {stats.referrers.length === 0 ? (
                <EmptyState>{t('admin.empty')}</EmptyState>
              ) : (
                <ul className="mt-3 space-y-2">
                  {stats.referrers.map((referrer) => (
                    <li
                      className="flex items-center justify-between gap-3 text-body-sm"
                      key={referrer.host}
                    >
                      <span className="min-w-0 truncate text-text-primary" dir="ltr">
                        {referrer.host}
                      </span>
                      <span className="shrink-0 text-label-sm text-text-secondary">
                        {formatNumber(referrer.pageViews, language)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="card mt-4 p-4">
            <h2 className="text-title-md text-text-primary">{t('admin.chart.hourly')}</h2>
            <div
              aria-label={t('admin.chart.hourly')}
              className="mt-4 flex h-24 items-end gap-1"
              role="img"
            >
              {stats.hourly.map((hour) => {
                const percent = Math.round((hour.pageViews / maxHourly) * 100);
                return (
                  <div
                    className="min-w-0 flex-1 rounded-t bg-primary/50"
                    key={hour.hour}
                    style={{
                      height: `${hour.pageViews > 0 ? Math.max(percent, 4) : 0}%`,
                    }}
                    title={`${String(hour.hour).padStart(2, '0')}:00 – ${formatNumber(
                      hour.pageViews,
                      language,
                    )}`}
                  />
                );
              })}
            </div>
            <div className="mt-2 flex justify-between text-label-sm text-text-muted">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <span>18</span>
              <span>23</span>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

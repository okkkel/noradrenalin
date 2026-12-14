// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { apiClient } from '../../../core/api-client';
import { AdminAnalyticsPage } from './AdminAnalyticsPage';
import type { VisitorStats } from '../api/analytics';

const authState = { currentUser: { isAdmin: true } };

vi.mock('../../../core/auth/context/AuthContext', () => ({
  useAuth: () => authState,
}));
vi.mock('../../../core/api-client', () => ({
  apiClient: { get: vi.fn() },
}));

const get = vi.mocked(apiClient.get);

function stats(overrides: Partial<VisitorStats> = {}): VisitorStats {
  return {
    rangeDays: 30,
    generatedAt: '2026-12-14T10:00:00Z',
    totals: {
      pageViews: 42,
      uniqueVisitors: 12,
      loggedInVisitors: 3,
      pageViewsToday: 9,
      uniqueVisitorsToday: 4,
      loggedInVisitorsToday: 1,
      onlineNow: 2,
      loggedInOnline: 1,
    },
    daily: [
      { date: '2026-12-13', pageViews: 20, uniqueVisitors: 6, loggedInVisitors: 2 },
      { date: '2026-12-14', pageViews: 22, uniqueVisitors: 7, loggedInVisitors: 1 },
    ],
    hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, pageViews: hour })),
    countries: [{ country: 'DE', pageViews: 40, uniqueVisitors: 11 }],
    paths: [{ path: '/for-you', pageViews: 30 }],
    referrers: [{ host: 'google.com', pageViews: 8 }],
    recentUsers: [
      {
        id: 'u1',
        name: 'Alice',
        username: 'alice',
        avatarUrl: null,
        country: 'DE',
        lastSeenAt: '2026-12-14T09:59:00Z',
        pageViews: 5,
        online: true,
      },
    ],
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/admin']}>
      <Routes>
        <Route element={<AdminAnalyticsPage />} path="/admin" />
        <Route element={<div>feed target</div>} path="/for-you" />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.currentUser = { isAdmin: true };
  get.mockResolvedValue({ ok: true, data: stats() });
});

afterEach(cleanup);

describe('AdminAnalyticsPage', () => {
  it('redirects non-admins away from the dashboard', () => {
    authState.currentUser = { isAdmin: false };
    renderPage();
    expect(screen.getByText('feed target')).toBeTruthy();
  });

  it('renders totals, countries and logged-in users for admins', async () => {
    renderPage();

    const tz = String(-new Date().getTimezoneOffset());
    expect(await screen.findByText('Visitor statistics')).toBeTruthy();
    expect(screen.getByText('42', { selector: 'p' })).toBeTruthy();
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getAllByText(/Germany/).length).toBeGreaterThan(0);
    expect(get).toHaveBeenCalledWith(
      `/api/admin/visitors?days=30&tzOffsetMinutes=${tz}`,
    );
  });

  it('reloads with the selected range', async () => {
    renderPage();
    expect(await screen.findByText('Visitor statistics')).toBeTruthy();

    const tz = String(-new Date().getTimezoneOffset());
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));

    expect(get).toHaveBeenLastCalledWith(
      `/api/admin/visitors?days=7&tzOffsetMinutes=${tz}`,
    );
  });
});

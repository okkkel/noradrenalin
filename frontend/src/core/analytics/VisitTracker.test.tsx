// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { VisitTracker } from './VisitTracker';

const authState = { isAuthenticated: false };

vi.mock('../auth/context/AuthContext', () => ({
  useAuth: () => authState,
}));
vi.mock('../api-client', () => ({
  getAccessToken: () => null,
}));

function renderTracker() {
  return render(
    <MemoryRouter initialEntries={['/for-you']}>
      <VisitTracker />
    </MemoryRouter>,
  );
}

function bodyOf(call: unknown[]): Record<string, unknown> {
  return JSON.parse((call[1] as RequestInit).body as string);
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  authState.isAuthenticated = false;
  fetchMock = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('sends a pageview and attributes the session once auth is restored', async () => {
  const { rerender } = renderTracker();

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(bodyOf(fetchMock.mock.calls[0])).toMatchObject({
    path: '/for-you',
    kind: 'pageview',
  });

  authState.isAuthenticated = true;
  rerender(
    <MemoryRouter initialEntries={['/for-you']}>
      <VisitTracker />
    </MemoryRouter>,
  );

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(bodyOf(fetchMock.mock.calls[1])).toMatchObject({
    path: '/for-you',
    kind: 'heartbeat',
  });
});

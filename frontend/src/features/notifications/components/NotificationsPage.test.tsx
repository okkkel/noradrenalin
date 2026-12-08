// @vitest-environment jsdom
/**
 * NotificationsPage behaviour against a mocked API: empty state, list copy per
 * kind, mark-all-read, click navigation targets, load-more and retry.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { fetchNotifications, markAllNotificationsRead, markNotificationRead } from '../api';
import type { NotificationDto } from '../types';
import { NotificationsPage } from './NotificationsPage';

afterEach(cleanup);

vi.mock('../api', () => ({
  NOTIFICATIONS_PAGE_SIZE: 20,
  fetchNotifications: vi.fn(),
  fetchUnreadCount: vi.fn(),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}));

const fetchPage = vi.mocked(fetchNotifications);
const markRead = vi.mocked(markNotificationRead);
const markAll = vi.mocked(markAllNotificationsRead);

function notification(overrides: Partial<NotificationDto> = {}): NotificationDto {
  return {
    id: 'n1',
    kind: 'like',
    actor: { id: 'u1', displayName: 'Ada', username: 'ada', avatarUrl: null },
    videoId: 'v1',
    commentId: null,
    conversationId: null,
    read: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/notifications']}>
      <Routes>
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/video/:id" element={<div>video target</div>} />
        <Route path="/messages/:id" element={<div>messages target</div>} />
        <Route path="/profile/:id" element={<div>profile target</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('NotificationsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchPage.mockResolvedValue({ items: [], nextCursor: null });
    markRead.mockResolvedValue(undefined);
    markAll.mockResolvedValue(undefined);
  });

  it('shows the empty state when there are no notifications', async () => {
    renderPage();

    expect(await screen.findByText('No notifications yet')).toBeTruthy();
    expect(
      screen.getByText('Likes, comments, follows and friend requests will show up here.'),
    ).toBeTruthy();
    expect(fetchPage).toHaveBeenCalledWith(null, 20);
  });

  it('renders a localized row per notification kind', async () => {
    fetchPage.mockResolvedValue({
      items: [
        notification({ id: 'n1', kind: 'like' }),
        notification({
          id: 'n2',
          kind: 'comment',
          actor: { id: 'u2', displayName: 'Grace', username: null, avatarUrl: null },
          videoId: 'v2',
        }),
        notification({
          id: 'n3',
          kind: 'follow',
          actor: { id: 'u3', displayName: 'Linus', username: null, avatarUrl: null },
          videoId: null,
        }),
        notification({ id: 'n4', kind: 'system', actor: null, videoId: null }),
      ],
      nextCursor: null,
    });

    renderPage();

    expect(await screen.findByText('Ada liked your video')).toBeTruthy();
    expect(screen.getByText('Grace commented on your video')).toBeTruthy();
    expect(screen.getByText('Linus started following you')).toBeTruthy();
    expect(screen.getByText('You have a new notification')).toBeTruthy();
  });

  it('marks all notifications as read and clears the unread count', async () => {
    fetchPage.mockResolvedValue({
      items: [notification({ id: 'n1' }), notification({ id: 'n2', kind: 'follow' })],
      nextCursor: null,
    });

    renderPage();

    expect(await screen.findByText('2 unread')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));

    await waitFor(() => expect(markAll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('2 unread')).toBeNull());
    expect(
      (screen.getByRole('button', { name: 'Mark all read' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('marks a row read and navigates to its video', async () => {
    fetchPage.mockResolvedValue({
      items: [notification({ id: 'n1', kind: 'like', videoId: 'v1' })],
      nextCursor: null,
    });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Ada liked your video/ }));

    expect(await screen.findByText('video target')).toBeTruthy();
    expect(markRead).toHaveBeenCalledWith('n1');
  });

  it('navigates to a conversation when the notification has a conversationId', async () => {
    fetchPage.mockResolvedValue({
      items: [
        notification({
          id: 'n1',
          kind: 'comment',
          videoId: null,
          conversationId: 'c1',
        }),
      ],
      nextCursor: null,
    });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Ada commented/ }));

    expect(await screen.findByText('messages target')).toBeTruthy();
  });

  it('falls back to the actor profile when there is no video or conversation', async () => {
    fetchPage.mockResolvedValue({
      items: [
        notification({
          id: 'n1',
          kind: 'follow',
          actor: { id: 'u9', displayName: 'Ada', username: null, avatarUrl: null },
          videoId: null,
        }),
      ],
      nextCursor: null,
    });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Ada started following/ }));

    expect(await screen.findByText('profile target')).toBeTruthy();
  });

  it('loads the next page and appends it without duplicates', async () => {
    fetchPage
      .mockResolvedValueOnce({ items: [notification({ id: 'n1' })], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({
        items: [
          notification({ id: 'n1' }),
          notification({
            id: 'n2',
            kind: 'follow',
            actor: { id: 'u2', displayName: 'Grace', username: null, avatarUrl: null },
            videoId: null,
          }),
        ],
        nextCursor: null,
      });

    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));

    await waitFor(() => expect(fetchPage).toHaveBeenCalledWith('cursor-1', 20));
    expect(await screen.findByText('Grace started following you')).toBeTruthy();
    expect(screen.getAllByText('Ada liked your video')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('shows an error state and retries the first page', async () => {
    fetchPage
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ items: [], nextCursor: null });

    renderPage();

    expect(await screen.findByText('Could not load notifications')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('No notifications yet')).toBeTruthy();
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });
});

// @vitest-environment jsdom
/**
 * NewMessageDialog: user picker (search → conversation) and inline DM-policy
 * errors. Search and conversation APIs are mocked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { socialApi } from '../../friends/api/friends';
import { createConversation } from '../api';
import { NewMessageDialog } from './NewMessageDialog';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

vi.mock('../../friends/api/friends', () => ({
  socialApi: { searchUsers: vi.fn() },
}));

vi.mock('../api', () => ({
  createConversation: vi.fn(),
}));

const searchUsers = vi.mocked(socialApi.searchUsers);
const create = vi.mocked(createConversation);

const bob = {
  id: 'u2',
  username: 'bob',
  displayName: 'Bob',
  avatarUrl: null,
};

describe('NewMessageDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('searches users and starts the conversation on selection', async () => {
    searchUsers.mockResolvedValue([bob]);
    create.mockResolvedValue('c-9');
    const onStarted = vi.fn();

    render(<NewMessageDialog open onClose={() => {}} onStarted={onStarted} />);

    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'bo' } });

    await waitFor(() => expect(searchUsers).toHaveBeenCalledWith('bo'));
    const result = await screen.findByText('Bob');
    fireEvent.click(result);

    await waitFor(() => expect(create).toHaveBeenCalledWith('u2'));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith('c-9'));
  });

  it('does not search below the minimum length', async () => {
    render(<NewMessageDialog open onClose={() => {}} onStarted={() => {}} />);

    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'b' } });

    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(searchUsers).not.toHaveBeenCalled();
    expect(screen.getByText(/type at least 2 characters/i)).toBeTruthy();
  });

  it('surfaces a DM-policy rejection inline', async () => {
    searchUsers.mockResolvedValue([bob]);
    create.mockRejectedValue(new Error('This user only accepts messages from friends'));

    render(<NewMessageDialog open onClose={() => {}} onStarted={() => {}} />);

    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'bo' } });
    const result = await screen.findByText('Bob');
    fireEvent.click(result);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('This user only accepts messages from friends');
  });
});

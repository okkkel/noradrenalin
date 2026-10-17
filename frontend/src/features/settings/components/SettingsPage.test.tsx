// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsPage } from './SettingsPage';
import { settingsService } from '../api/settingsService';
import { profileService, type ProfileData } from '../../profile/api/profileService';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

vi.mock('../api/settingsService', () => ({
  settingsService: {
    fetchSettings: vi.fn(),
    updateSettings: vi.fn(),
    changePassword: vi.fn(),
    deleteAccount: vi.fn(),
  },
}));

vi.mock('../../profile/api/profileService', () => ({
  profileService: {
    fetchMyProfile: vi.fn(),
    updateProfile: vi.fn(),
    uploadAvatar: vi.fn(),
  },
}));

const { logoutMock } = vi.hoisted(() => ({ logoutMock: vi.fn() }));

vi.mock('../../../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ logout: logoutMock, refreshCurrentUser: vi.fn() }),
}));

const settingsApi = vi.mocked(settingsService);
const profileApi = vi.mocked(profileService);

const defaultSettings = {
  privateAccount: false,
  dmPolicy: 'everyone' as const,
  allowDownloads: false,
  notifyPush: true,
  notifyEmail: false,
  notifyMentions: true,
  autoplayMuted: true,
};

const profile: ProfileData = {
  id: 'me',
  username: 'meuser',
  displayName: 'Me User',
  avatarUrl: null,
  bio: 'Hello',
  email: 'me@example.com',
  videosCount: 0,
  followersCount: 3,
  followingCount: 1,
  likesCount: 7,
  isFollowing: false,
  hasPassword: true,
};

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // jsdom has no IntersectionObserver/scrollIntoView; the scroll spy and the
    // jump links are inert here.
    vi.stubGlobal(
      'IntersectionObserver',
      class MockIntersectionObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('persists a privacy toggle through the settings API', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);
    settingsApi.updateSettings.mockResolvedValue({ ...defaultSettings, privateAccount: true });

    render(<SettingsPage />);

    const toggle = await screen.findByRole('switch', { name: 'Private account' });
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(settingsApi.updateSettings).toHaveBeenCalledWith({ privateAccount: true }),
    );
    expect(await screen.findByText('Saved ✓')).toBeTruthy();
  });

  it('persists the DM policy select', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);
    settingsApi.updateSettings.mockResolvedValue({ ...defaultSettings, dmPolicy: 'friends' });

    render(<SettingsPage />);

    const select = await screen.findByRole('combobox', { name: 'Direct messages' });
    fireEvent.change(select, { target: { value: 'friends' } });

    await waitFor(() =>
      expect(settingsApi.updateSettings).toHaveBeenCalledWith({ dmPolicy: 'friends' }),
    );
  });

  it('renders the Language section with the settings language controls', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);

    render(<SettingsPage />);

    expect(await screen.findByRole('heading', { name: 'Language' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'App language' })).toBeTruthy();
  });

  it('renders the password section only for password-based accounts', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue({ ...profile, hasPassword: false });

    render(<SettingsPage />);
    await screen.findByRole('switch', { name: 'Private account' });
    expect(screen.queryByText('Change password')).toBeNull();
  });

  it('shows the password section when the account has a password', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);

    render(<SettingsPage />);
    expect(await screen.findByText('Change password')).toBeTruthy();
  });

  it('deletes the account only after confirmation with the password', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);
    settingsApi.deleteAccount.mockResolvedValue(undefined);

    render(<SettingsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));

    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Password'), {
      target: { value: 'hunter2secret' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete account' }));

    await waitFor(() =>
      expect(settingsApi.deleteAccount).toHaveBeenCalledWith('hunter2secret'),
    );
    expect(logoutMock).toHaveBeenCalled();
  });

  it('shows a load error with a retry action', async () => {
    profileApi.fetchMyProfile.mockRejectedValue(new Error('boom'));
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);

    render(<SettingsPage />);

    expect(await screen.findByText('boom')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

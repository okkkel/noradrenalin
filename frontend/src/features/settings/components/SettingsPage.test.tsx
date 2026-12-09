// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsPage } from './SettingsPage';
import { settingsService } from '../api/settingsService';
import { profileService, type ProfileData } from '../../profile/api/profileService';
import packageJson from '../../../../package.json';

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
  autoplay: true,
  loop: true,
};

const profile: ProfileData = {
  id: 'me',
  username: 'meuser',
  displayName: 'Me User',
  avatarUrl: null,
  bannerUrl: null,
  bio: 'Hello',
  email: 'me@example.com',
  videosCount: 0,
  followersCount: 3,
  followingCount: 1,
  likesCount: 7,
  isFollowing: false,
  followStatus: 'none' as const,
  canViewContent: true,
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

  it('persists the DM policy select through the themed popover', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);
    settingsApi.updateSettings.mockResolvedValue({ ...defaultSettings, dmPolicy: 'friends' });

    render(<SettingsPage />);

    const trigger = await screen.findByRole('combobox', { name: 'Direct messages' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('option', { name: 'Friends only' }));

    await waitFor(() =>
      expect(settingsApi.updateSettings).toHaveBeenCalledWith({ dmPolicy: 'friends' }),
    );
  });

  it('persists the playback toggles autoplay and loop', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);
    settingsApi.updateSettings
      .mockResolvedValueOnce({ ...defaultSettings, autoplay: false })
      .mockResolvedValueOnce({ ...defaultSettings, autoplay: false, loop: false });

    render(<SettingsPage />);

    fireEvent.click(await screen.findByRole('switch', { name: 'Autoplay' }));
    await waitFor(() =>
      expect(settingsApi.updateSettings).toHaveBeenCalledWith({ autoplay: false }),
    );

    fireEvent.click(screen.getByRole('switch', { name: 'Loop videos' }));
    await waitFor(() =>
      expect(settingsApi.updateSettings).toHaveBeenCalledWith({ loop: false }),
    );
  });

  it('renders the Language section with the settings language controls', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);

    render(<SettingsPage />);

    expect(await screen.findByRole('heading', { name: 'Language' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'App language' })).toBeTruthy();
  });

  it('disables undelivered channels but keeps mention settings active', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);

    render(<SettingsPage />);

    const section = await screen.findByRole('region', { name: 'Notifications' });
    expect(within(section).getByText(/in-app notifications are active/i)).toBeTruthy();
    // Push and email are not delivered yet, so their toggles are disabled.
    expect(
      (within(section).getByRole('switch', { name: 'Push notifications' }) as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (within(section).getByRole('switch', { name: 'Email notifications' }) as HTMLInputElement).disabled,
    ).toBe(true);
    // Mentions drive real in-app notifications and stay editable.
    expect(
      (within(section).getByRole('switch', { name: 'Mentions and tags' }) as HTMLInputElement).disabled,
    ).toBe(false);
  });

  it('changes the password for password-based accounts', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);
    settingsApi.changePassword.mockResolvedValue(undefined);

    render(<SettingsPage />);

    fireEvent.change(await screen.findByLabelText('Current password'), {
      target: { value: 'old-secret-1' },
    });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    await waitFor(() =>
      expect(settingsApi.changePassword).toHaveBeenCalledWith('old-secret-1', 'new-secret-1'),
    );
    expect(
      await screen.findByText('Password updated. All sessions were signed out.'),
    ).toBeTruthy();
  });

  it('validates the password form before calling the API', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);

    render(<SettingsPage />);

    fireEvent.change(await screen.findByLabelText('Current password'), {
      target: { value: 'old-secret-1' },
    });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'other-secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    expect(await screen.findByText('Passwords do not match')).toBeTruthy();
    expect(settingsApi.changePassword).not.toHaveBeenCalled();
  });

  it('shows the server error when the password change fails', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);
    settingsApi.changePassword.mockRejectedValue(new Error('Current password is incorrect'));

    render(<SettingsPage />);

    fireEvent.change(await screen.findByLabelText('Current password'), {
      target: { value: 'wrong-secret' },
    });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.change(screen.getByLabelText('Confirm new password'), {
      target: { value: 'new-secret-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    expect(await screen.findByText('Current password is incorrect')).toBeTruthy();
  });

  it('shows the Google note instead of the password form for Google-only accounts', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue({ ...profile, hasPassword: false });

    render(<SettingsPage />);

    expect(
      await screen.findByText('You signed in with Google, so your account has no password.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Current password')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Update password' })).toBeNull();
  });

  it('renders the About & Legal section with app name, version and license note', async () => {
    settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
    profileApi.fetchMyProfile.mockResolvedValue(profile);

    render(<SettingsPage />);

    const section = await screen.findByRole('region', { name: 'About & Legal' });
    expect(within(section).getByText('Noradrenalin')).toBeTruthy();
    expect(within(section).getByText(`v${packageJson.version}`)).toBeTruthy();
    expect(within(section).getByText('Not specified yet')).toBeTruthy();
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

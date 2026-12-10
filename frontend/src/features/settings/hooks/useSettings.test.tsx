// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useSettings } from './useSettings';
import { settingsService } from '../api/settingsService';
import { profileService, type ProfileData } from '../../profile/api/profileService';
import { uploadAvatarFromFile } from '../../profile/utils/mediaUpload';
import { PLAYBACK_SETTINGS_CHANGED_EVENT } from '../../../core/playback/playbackSettings';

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

vi.mock('../../profile/utils/mediaUpload', () => ({
  uploadAvatarFromFile: vi.fn(),
}));

vi.mock('../../../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ logout: vi.fn(), refreshCurrentUser: vi.fn() }),
}));

const settingsApi = vi.mocked(settingsService);
const profileApi = vi.mocked(profileService);
const compressAndUploadAvatar = vi.mocked(uploadAvatarFromFile);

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
  bio: null,
  email: 'me@example.com',
  videosCount: 0,
  followersCount: 0,
  followingCount: 0,
  likesCount: 0,
  isFollowing: false,
  followStatus: 'none' as const,
  canViewContent: true,
  hasPassword: true,
};

function mockLoad(): void {
  settingsApi.fetchSettings.mockResolvedValue(defaultSettings);
  profileApi.fetchMyProfile.mockResolvedValue(profile);
}

describe('useSettings avatar upload', () => {
  it('goes through the shared compress pipeline instead of uploading the raw file', async () => {
    mockLoad();
    compressAndUploadAvatar.mockResolvedValue({
      ...profile,
      avatarUrl: 'http://localhost:8000/media/avatars/me/a.webp',
    });

    const { result } = renderHook(() => useSettings());
    await waitFor(() => expect(result.current.settings).not.toBeNull());

    const file = new File(['x'], 'photo.png', { type: 'image/png' });
    await act(async () => {
      await result.current.uploadAvatar(file);
    });

    expect(compressAndUploadAvatar).toHaveBeenCalledWith(file);
    // The raw service must not be called directly anymore.
    expect(profileApi.uploadAvatar).not.toHaveBeenCalled();
  });
});

describe('useSettings playback event', () => {
  it('announces playback updates to mounted players (no reload)', async () => {
    mockLoad();
    settingsApi.updateSettings.mockResolvedValue({ ...defaultSettings, autoplay: false });
    const listener = vi.fn();
    window.addEventListener(PLAYBACK_SETTINGS_CHANGED_EVENT, listener);

    try {
      const { result } = renderHook(() => useSettings());
      await waitFor(() => expect(result.current.settings).not.toBeNull());

      await act(async () => {
        await result.current.updateSettings('playback', { autoplay: false });
      });

      expect(listener).toHaveBeenCalledTimes(1);
      const event = listener.mock.calls[0][0] as CustomEvent;
      expect(event.detail).toEqual({ autoplay: false, autoplayMuted: true, loop: true });
    } finally {
      window.removeEventListener(PLAYBACK_SETTINGS_CHANGED_EVENT, listener);
    }
  });

  it('stays silent for non-playback updates', async () => {
    mockLoad();
    settingsApi.updateSettings.mockResolvedValue({ ...defaultSettings, privateAccount: true });
    const listener = vi.fn();
    window.addEventListener(PLAYBACK_SETTINGS_CHANGED_EVENT, listener);

    try {
      const { result } = renderHook(() => useSettings());
      await waitFor(() => expect(result.current.settings).not.toBeNull());

      await act(async () => {
        await result.current.updateSettings('privacy', { privateAccount: true });
      });

      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(PLAYBACK_SETTINGS_CHANGED_EVENT, listener);
    }
  });
});

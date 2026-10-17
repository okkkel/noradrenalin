// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProfilePage } from './ProfilePage';
import { profileService, type ProfileData } from '../api/profileService';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

vi.mock('../api/profileService', () => ({
  profileService: {
    fetchOwnProfile: vi.fn(),
    fetchUserProfile: vi.fn(),
    fetchLikedVideos: vi.fn(),
    fetchSavedVideos: vi.fn(),
    updateProfile: vi.fn(),
    uploadAvatar: vi.fn(),
  },
}));

vi.mock('../../../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'me' }, refreshCurrentUser: vi.fn() }),
}));

// HLS attachment per grid card is irrelevant here; render the cards without it.
vi.mock('../../../core/hls/VideoPlayer', () => ({
  VideoPlayer: () => null,
}));

const api = vi.mocked(profileService);

const ownProfile: ProfileData = {
  id: 'me',
  username: 'meuser',
  displayName: 'Me User',
  avatarUrl: null,
  bio: 'Hello there',
  email: 'me@example.com',
  videosCount: 0,
  followersCount: 3,
  followingCount: 1,
  likesCount: 7,
  isFollowing: false,
  hasPassword: true,
};

function renderProfile(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/profile/:userId" element={<ProfilePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProfilePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows Videos/Liked/Saved on the own profile and loads the selected list lazily', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });
    api.fetchLikedVideos.mockResolvedValue({ videos: [], nextCursor: null });

    renderProfile('/profile');

    expect(await screen.findByRole('tab', { name: 'Videos' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Liked' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Saved' })).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy(); // likes stat

    // Nothing is fetched before the tab is opened.
    expect(api.fetchLikedVideos).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: 'Liked' }));

    await waitFor(() => expect(api.fetchLikedVideos).toHaveBeenCalledWith(null));
    expect(await screen.findByText('No liked videos yet')).toBeTruthy();
  });

  it('shows the saved empty state after loading the saved tab', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });
    api.fetchSavedVideos.mockResolvedValue({ videos: [], nextCursor: null });

    renderProfile('/profile');

    fireEvent.click(await screen.findByRole('tab', { name: 'Saved' }));

    await waitFor(() => expect(api.fetchSavedVideos).toHaveBeenCalledWith(null));
    expect(await screen.findByText('No saved videos yet')).toBeTruthy();
  });

  it('hides Liked/Saved on a foreign profile and shows Message + Follow instead', async () => {
    api.fetchUserProfile.mockResolvedValue({
      profile: { ...ownProfile, id: 'other', username: 'other', displayName: 'Other User' },
      videos: [],
    });

    renderProfile('/profile/other');

    expect(await screen.findByRole('heading', { name: 'Other User' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Videos' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Liked' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Saved' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Message' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Follow' })).toBeTruthy();
  });

  it('offers Edit profile on the own profile', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });

    renderProfile('/profile');

    expect(await screen.findByRole('button', { name: 'Edit profile' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Message' })).toBeNull();
  });
});

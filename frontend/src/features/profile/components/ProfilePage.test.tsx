// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastHost } from '../../../core/ui';
import { ProfilePage } from './ProfilePage';
import { profileService, type ProfileData } from '../api/profileService';
import { uploadAvatarFromFile, uploadBannerFromFile } from '../utils/mediaUpload';
import { ImageProcessingError } from '../../../core/media/imageProcessing';
import { createConversation } from '../../chat/api';
import type { Video } from '../../../core/types';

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
    uploadBanner: vi.fn(),
    clearBanner: vi.fn(),
  },
}));

// The Message button starts a conversation through the chat API; mocked so the
// error-toast path can be asserted without a network.
vi.mock('../../chat/api', () => ({
  createConversation: vi.fn(),
}));

// Real `mediaErrorMessage`, mocked upload pipelines (jsdom has no canvas).
vi.mock('../utils/mediaUpload', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/mediaUpload')>();
  return {
    ...actual,
    uploadAvatarFromFile: vi.fn(),
    uploadBannerFromFile: vi.fn(),
  };
});

// Stand-in crop dialog: renders the title and exposes confirm/cancel.
vi.mock('../../../core/ui/ImageCropModal', () => ({
  ImageCropModal: ({
    open,
    title,
    onConfirm,
    onCancel,
  }: {
    open: boolean;
    title?: string;
    onConfirm: (rect: { x: number; y: number; width: number; height: number }) => void;
    onCancel: () => void;
  }) =>
    open ? (
      <div>
        <span>{title}</span>
        <button type="button" onClick={() => onConfirm({ x: 10, y: 20, width: 100, height: 100 })}>
          crop-confirm
        </button>
        <button type="button" onClick={onCancel}>
          crop-cancel
        </button>
      </div>
    ) : null,
}));

const { refreshMock } = vi.hoisted(() => ({ refreshMock: vi.fn() }));

vi.mock('../../../core/auth/context/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'me' }, refreshCurrentUser: refreshMock }),
}));

// HLS attachment per grid card is irrelevant here; render the cards without it.
vi.mock('../../../core/hls/VideoPlayer', () => ({
  VideoPlayer: () => null,
}));

const api = vi.mocked(profileService);
const avatarUploadMock = vi.mocked(uploadAvatarFromFile);
const bannerUploadMock = vi.mocked(uploadBannerFromFile);
const createConversationMock = vi.mocked(createConversation);

const ownProfile: ProfileData = {
  id: 'me',
  username: 'meuser',
  displayName: 'Me User',
  avatarUrl: null,
  bannerUrl: null,
  bio: 'Hello there',
  email: 'me@example.com',
  videosCount: 0,
  followersCount: 3,
  followingCount: 1,
  likesCount: 7,
  isFollowing: false,
  followStatus: 'none',
  canViewContent: true,
  hasPassword: true,
};

/** Foreign profile fixture (public by default). */
const otherProfile: ProfileData = {
  ...ownProfile,
  id: 'other',
  username: 'other',
  displayName: 'Other User',
  email: null,
  bio: null,
  isFollowing: false,
  followStatus: 'none',
  hasPassword: false,
};

const video: Video = {
  id: 'v1',
  title: 'Sunset timelapse',
  description: null,
  tags: ['timelapse'],
  durationSeconds: 65,
  thumbnailUrl: null,
  streamUrl: 'http://localhost/media/videos/v1/video.mp4',
  shareUrl: '/video/v1',
  author: { id: 'me', username: 'meuser', displayName: 'Me User' },
  createdAt: '2026-10-15T10:00:00Z',
  status: 'ready',
  viewsCount: 234,
  likesCount: 12,
};

function renderProfile(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/profile/:userId" element={<ProfilePage />} />
      </Routes>
      {/* The app mounts the toast host at the root; errors surface there. */}
      <ToastHost />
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
    expect(screen.getByRole('tablist').className).toContain('tabs--underline');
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
    api.fetchUserProfile.mockResolvedValue({ profile: otherProfile, videos: [] });

    renderProfile('/profile/other');

    expect(await screen.findByRole('heading', { name: 'Other User' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Videos' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Liked' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Saved' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Message' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Follow Other User' })).toBeTruthy();
  });

  it('offers Edit profile on the own profile', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });

    renderProfile('/profile');

    expect(await screen.findByRole('button', { name: 'Edit profile' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Message' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Follow/ })).toBeNull();
  });

  it('treats /profile/{ownId} as the own profile: Edit + share, no Message/Follow', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });

    renderProfile('/profile/me');

    expect(await screen.findByRole('button', { name: 'Edit profile' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share profile' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Message' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Follow/ })).toBeNull();
    // The own route loads `/api/users/me`, never the public profile endpoint.
    expect(api.fetchOwnProfile).toHaveBeenCalledTimes(1);
    expect(api.fetchUserProfile).not.toHaveBeenCalled();
  });

  it('shows the lock state instead of the grid on a locked private account', async () => {
    api.fetchUserProfile.mockResolvedValue({
      profile: { ...otherProfile, canViewContent: false },
      videos: [],
    });

    const { container } = renderProfile('/profile/other');

    expect(await screen.findByText('This account is private')).toBeTruthy();
    expect(screen.getByText('Follow this account to see its videos.')).toBeTruthy();
    expect(container.querySelector('.lock-state')).toBeTruthy();
    // No empty "No videos available" text, no grid, but the follow actions stay.
    expect(screen.queryByText('No videos available.')).toBeNull();
    expect(screen.queryByRole('link', { name: /Sunset timelapse/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Follow Other User' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Message' })).toBeTruthy();
    // The bio stays empty (backend answers `null` when hidden).
    expect(container.querySelector('p.text-body-md')).toBeNull();
  });

  it('replaces the lock hint with the pending-request note for `requested`', async () => {
    api.fetchUserProfile.mockResolvedValue({
      profile: { ...otherProfile, canViewContent: false, followStatus: 'requested' },
      videos: [],
    });

    renderProfile('/profile/other');

    expect(await screen.findByText('Your follow request is pending.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Follow request to Other User is pending/ })).toBeTruthy();
  });

  it('updates the follower count from the server response after following', async () => {
    api.fetchUserProfile.mockResolvedValue({
      profile: { ...otherProfile, followersCount: 3 },
      videos: [],
    });
    const { socialApi } = await import('../../friends/api/friends');
    const followSpy = vi
      .spyOn(socialApi, 'follow')
      .mockResolvedValue({ isFollowing: true, followersCount: 4, followStatus: 'following' });

    renderProfile('/profile/other');
    await screen.findByRole('heading', { name: 'Other User' });
    expect(screen.getByText('3')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Follow Other User' }));

    await waitFor(() => expect(followSpy).toHaveBeenCalledWith('other'));
    expect(await screen.findByText('4')).toBeTruthy();
    followSpy.mockRestore();
  });

  it('shows the backend message as a themed toast when messaging fails', async () => {
    api.fetchUserProfile.mockResolvedValue({ profile: otherProfile, videos: [] });
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });
    createConversationMock.mockRejectedValue(
      new Error('{"error":"Cannot start a conversation with yourself"}')
    );

    renderProfile('/profile/other');
    fireEvent.click(await screen.findByRole('button', { name: 'Message' }));

    const alert = await screen.findByRole('alert');
    // Mapped i18n copy instead of the raw JSON body…
    expect(alert.textContent).toContain("You can't start a conversation with yourself.");
    // …and no raw JSON anywhere in the page.
    expect(alert.textContent).not.toContain('{"error"');
  });

  it('renders the cover header with an overlapping avatar and the @handle', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });

    const { container } = renderProfile('/profile');

    expect(await screen.findByRole('heading', { name: 'Me User' })).toBeTruthy();
    expect(container.querySelector('.profile-cover')).toBeTruthy();
    expect(container.querySelector('.profile-avatar')).toBeTruthy();
    expect(screen.getByText('@meuser')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change avatar' })).toBeTruthy();
  });

  it('renders videos as cards with duration, view and like meta', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [video] });

    renderProfile('/profile');

    const card = await screen.findByRole('link', { name: /Sunset timelapse/ });
    expect(card.getAttribute('href')).toBe('/video/v1');
    expect(screen.getByText('1:05')).toBeTruthy();
    expect(screen.getByText('234')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getAllByText('#timelapse').length).toBe(2);
  });

  it('copies the own profile link via the share button and confirms with a toast', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });

    renderProfile('/profile');

    fireEvent.click(await screen.findByRole('button', { name: 'Share profile' }));

    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(screen.getByRole('status').textContent).toContain('Copied');
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/profile`);
  });

  it('keeps the gradient cover and an upload action while no banner is set', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });

    const { container } = renderProfile('/profile');
    await screen.findByRole('heading', { name: 'Me User' });

    expect(container.querySelector('.profile-cover--accent')).toBeTruthy();
    expect(container.querySelector('.profile-cover__img')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add banner' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove banner' })).toBeNull();
  });

  it('renders the uploaded banner and offers change/remove on the own profile', async () => {
    api.fetchOwnProfile.mockResolvedValue({
      profile: { ...ownProfile, bannerUrl: 'http://localhost:8000/media/banners/me/x.webp' },
      videos: [],
    });

    const { container } = renderProfile('/profile');
    await screen.findByRole('heading', { name: 'Me User' });

    const image = container.querySelector('.profile-cover__img');
    expect(image?.getAttribute('src')).toBe('http://localhost:8000/media/banners/me/x.webp');
    expect(screen.getByRole('button', { name: 'Change banner' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove banner' })).toBeTruthy();
  });

  it('crops a picked avatar, uploads it and refreshes the current user', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });
    avatarUploadMock.mockResolvedValue({
      ...ownProfile,
      avatarUrl: 'http://localhost:8000/media/avatars/me/new.webp',
    });

    const { container } = renderProfile('/profile');
    await screen.findByRole('heading', { name: 'Me User' });

    const file = new File(['x'], 'photo.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload avatar'), { target: { files: [file] } });

    expect(await screen.findByText('Crop profile picture')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'crop-confirm' }));

    await waitFor(() => expect(avatarUploadMock).toHaveBeenCalledTimes(1));
    expect(avatarUploadMock.mock.calls[0][0]).toBe(file);
    expect(avatarUploadMock.mock.calls[0][1]).toEqual({ x: 10, y: 20, width: 100, height: 100 });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());

    // The new picture shows immediately on the page.
    await waitFor(() =>
      expect(container.querySelector('.avatar__img')?.getAttribute('src')).toBe(
        'http://localhost:8000/media/avatars/me/new.webp',
      ),
    );
    // The crop dialog closed after confirming.
    expect(screen.queryByText('Crop profile picture')).toBeNull();
  });

  it('crops and uploads a banner and shows it immediately', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });
    bannerUploadMock.mockResolvedValue({
      ...ownProfile,
      bannerUrl: 'http://localhost:8000/media/banners/me/new.webp',
    });

    const { container } = renderProfile('/profile');
    await screen.findByRole('heading', { name: 'Me User' });

    const file = new File(['x'], 'cover.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Add banner'), { target: { files: [file] } });

    expect(await screen.findByText('Crop banner')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'crop-confirm' }));

    await waitFor(() => expect(bannerUploadMock).toHaveBeenCalledTimes(1));
    expect(bannerUploadMock.mock.calls[0][0]).toBe(file);
    await waitFor(() =>
      expect(container.querySelector('.profile-cover__img')?.getAttribute('src')).toBe(
        'http://localhost:8000/media/banners/me/new.webp',
      ),
    );
    expect(refreshMock).toHaveBeenCalled();
  });

  it('removes the banner through PATCH { bannerUrl: null } and refreshes', async () => {
    api.fetchOwnProfile.mockResolvedValue({
      profile: { ...ownProfile, bannerUrl: 'http://localhost:8000/media/banners/me/old.webp' },
      videos: [],
    });
    api.clearBanner.mockResolvedValue({ ...ownProfile, bannerUrl: null });

    const { container } = renderProfile('/profile');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove banner' }));

    await waitFor(() => expect(api.clearBanner).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector('.profile-cover__img')).toBeNull());
  });

  it('shows a localized error when the picked avatar cannot be prepared', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });
    avatarUploadMock.mockRejectedValue(new ImageProcessingError('too_large'));

    renderProfile('/profile');
    await screen.findByRole('heading', { name: 'Me User' });

    const file = new File(['x'], 'huge.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload avatar'), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole('button', { name: 'crop-confirm' }));

    expect(await screen.findByText('The image must be 8 MB or smaller.')).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('shows the backend message when the avatar upload itself fails', async () => {
    api.fetchOwnProfile.mockResolvedValue({ profile: ownProfile, videos: [] });
    avatarUploadMock.mockRejectedValue(new Error('Upload failed (413)'));

    renderProfile('/profile');
    await screen.findByRole('heading', { name: 'Me User' });

    const file = new File(['x'], 'photo.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Upload avatar'), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole('button', { name: 'crop-confirm' }));

    expect(await screen.findByText('Upload failed (413)')).toBeTruthy();
  });

  it('does not offer banner controls on a foreign profile', async () => {
    api.fetchUserProfile.mockResolvedValue({
      profile: { ...ownProfile, id: 'other', username: 'other', displayName: 'Other User' },
      videos: [],
    });

    renderProfile('/profile/other');
    await screen.findByRole('heading', { name: 'Other User' });

    expect(screen.queryByRole('button', { name: 'Add banner' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change banner' })).toBeNull();
  });
});

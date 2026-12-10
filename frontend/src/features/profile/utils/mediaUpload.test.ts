// @vitest-environment jsdom
/**
 * Tests of the avatar/banner upload pipelines with mocked services: crop +
 * compress call order, presign/PUT/PATCH delegation via `profileService`, and
 * the error codes that the UI maps to i18n messages.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CropRect } from '../../../core/ui/imageCrop';
import { profileService } from '../api/profileService';
import { mediaErrorMessage, uploadAvatarFromFile, uploadBannerFromFile } from './mediaUpload';
import {
  decodeImageFile,
  encodeCroppedImage,
  ImageProcessingError,
  MAX_SOURCE_BYTES,
} from '../../../core/media/imageProcessing';
import { AVATAR_PRESET, BANNER_PRESET } from './mediaPresets';

vi.mock('../api/profileService', () => ({
  profileService: {
    uploadAvatar: vi.fn(),
    uploadBanner: vi.fn(),
  },
  MAX_AVATAR_BYTES: 5 * 1024 * 1024,
  MAX_BANNER_BYTES: 8 * 1024 * 1024,
}));

// Keep the real validation/presets/error class, mock the canvas-touching parts.
vi.mock('../../../core/media/imageProcessing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../core/media/imageProcessing')>();
  return {
    ...actual,
    decodeImageFile: vi.fn(),
    encodeCroppedImage: vi.fn(),
  };
});

const api = vi.mocked(profileService);
const decodeMock = vi.mocked(decodeImageFile);
const encodeMock = vi.mocked(encodeCroppedImage);

const crop: CropRect = { x: 10, y: 20, width: 512, height: 512 };

/** Tiny file with a faked byte size (allocating 8 MB in a test is wasteful). */
function makeFile(type: string, size: number): File {
  const file = new File(['x'], 'photo', { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

const freshProfile = {
  id: 'me',
  username: 'meuser',
  displayName: 'Me User',
  avatarUrl: 'http://localhost:8000/media/avatars/me/new.webp',
  bannerUrl: null as string | null,
  bio: null as string | null,
  email: null as string | null,
  videosCount: 0,
  followersCount: 0,
  followingCount: 0,
  likesCount: 0,
  isFollowing: false,
  followStatus: 'none' as const,
  canViewContent: true,
  hasPassword: true,
};

describe('uploadAvatarFromFile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    decodeMock.mockResolvedValue({ width: 4000, height: 3000 } as unknown as HTMLImageElement);
    encodeMock.mockResolvedValue(new File(['img'], 'prepared.webp', { type: 'image/webp' }));
    api.uploadAvatar.mockResolvedValue(freshProfile);
  });

  it('validates, decodes, compresses and delegates to the avatar service', async () => {
    const file = makeFile('image/png', 2 * 1024 * 1024);
    const onProgress = vi.fn();

    const result = await uploadAvatarFromFile(file, crop, onProgress);

    expect(decodeMock).toHaveBeenCalledWith(file);
    expect(encodeMock).toHaveBeenCalledWith(expect.anything(), crop, AVATAR_PRESET);
    expect(api.uploadAvatar).toHaveBeenCalledTimes(1);
    const [prepared, progress] = api.uploadAvatar.mock.calls[0];
    expect(prepared).toBeInstanceOf(File);
    expect(prepared.type).toBe('image/webp');
    expect(progress).toBe(onProgress);
    expect(result).toBe(freshProfile);
  });

  it('uses a centered square crop when no crop UI is involved (settings)', async () => {
    const file = makeFile('image/jpeg', 3 * 1024 * 1024);

    await uploadAvatarFromFile(file);

    expect(encodeMock).toHaveBeenCalledWith(expect.anything(), {
      x: 500,
      y: 0,
      width: 3000,
      height: 3000,
    }, AVATAR_PRESET);
    expect(api.uploadAvatar).toHaveBeenCalledTimes(1);
  });

  it('rejects unsupported file types before any decoding', async () => {
    const error = await uploadAvatarFromFile(makeFile('image/gif', 1024), crop).catch((e) => e);
    expect(error).toBeInstanceOf(ImageProcessingError);
    expect((error as ImageProcessingError).code).toBe('unsupported_type');
    expect(decodeMock).not.toHaveBeenCalled();
    expect(api.uploadAvatar).not.toHaveBeenCalled();
  });

  it('rejects oversized source files before any decoding', async () => {
    const error = await uploadAvatarFromFile(makeFile('image/png', MAX_SOURCE_BYTES + 1), crop).catch(
      (e) => e,
    );
    expect((error as ImageProcessingError).code).toBe('too_large');
    expect(decodeMock).not.toHaveBeenCalled();
  });

  it('propagates decode failures and does not call the service', async () => {
    decodeMock.mockRejectedValue(new ImageProcessingError('decode_failed'));
    const error = await uploadAvatarFromFile(makeFile('image/png', 1024), crop).catch((e) => e);
    expect((error as ImageProcessingError).code).toBe('decode_failed');
    expect(api.uploadAvatar).not.toHaveBeenCalled();
  });

  it('rejects when the compressed avatar still exceeds the backend limit', async () => {
    const huge = new File(['x'], 'huge.webp', { type: 'image/webp' });
    Object.defineProperty(huge, 'size', { value: 6 * 1024 * 1024 });
    encodeMock.mockResolvedValue(huge);

    const error = await uploadAvatarFromFile(makeFile('image/png', 1024), crop).catch((e) => e);
    expect((error as ImageProcessingError).code).toBe('too_large');
    expect(api.uploadAvatar).not.toHaveBeenCalled();
  });

  it('propagates service errors (network/backend) unchanged', async () => {
    api.uploadAvatar.mockRejectedValue(new Error('Upload failed (500)'));

    await expect(uploadAvatarFromFile(makeFile('image/png', 1024), crop)).rejects.toThrow(
      'Upload failed (500)',
    );
  });
});

describe('uploadBannerFromFile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    decodeMock.mockResolvedValue({ width: 6000, height: 3000 } as unknown as HTMLImageElement);
    encodeMock.mockResolvedValue(new File(['img'], 'prepared.webp', { type: 'image/webp' }));
    api.uploadBanner.mockResolvedValue({ ...freshProfile, bannerUrl: 'http://x/banner.webp' });
  });

  it('compresses with the banner preset and delegates to the banner service', async () => {
    const file = makeFile('image/jpeg', 4 * 1024 * 1024);

    const result = await uploadBannerFromFile(file, crop);

    expect(encodeMock).toHaveBeenCalledWith(expect.anything(), crop, BANNER_PRESET);
    expect(api.uploadBanner).toHaveBeenCalledTimes(1);
    expect(api.uploadAvatar).not.toHaveBeenCalled();
    expect(result.bannerUrl).toBe('http://x/banner.webp');
  });
});

describe('mediaErrorMessage', () => {
  const t = (key: string) => key;

  it('maps preparation error codes to i18n keys', () => {
    expect(mediaErrorMessage(new ImageProcessingError('too_large'), t)).toBe(
      'profile.media.error.too_large',
    );
    expect(mediaErrorMessage(new ImageProcessingError('unsupported_type'), t)).toBe(
      'profile.media.error.type',
    );
    expect(mediaErrorMessage(new ImageProcessingError('decode_failed'), t)).toBe(
      'profile.media.error.decode',
    );
    expect(mediaErrorMessage(new ImageProcessingError('encode_failed'), t)).toBe(
      'profile.media.error.encode',
    );
    expect(mediaErrorMessage(new ImageProcessingError('canvas_unsupported'), t)).toBe(
      'profile.media.error.unsupported',
    );
  });

  it('keeps server messages and falls back for unknown errors', () => {
    expect(mediaErrorMessage(new Error('boom'), t)).toBe('boom');
    expect(mediaErrorMessage('something', t)).toBe('profile.media.error.upload');
    expect(mediaErrorMessage(null, t)).toBeNull();
    expect(mediaErrorMessage(undefined, t)).toBeNull();
  });
});

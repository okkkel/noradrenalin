/**
 * End-to-end media pipelines of the profile feature:
 * pick → validate → crop (source rect from `ImageCropModal`) → compress
 * (canvas re-encode) → presign → PUT → `PATCH /api/users/me`.
 *
 * The React layer (`useMediaUpload`) calls these functions and refreshes
 * `AuthContext.currentUser` afterwards; keeping the pipeline free of React
 * makes it unit-testable with mocked services.
 */

import type { CropRect } from '../../../core/ui/imageCrop';
import {
  centeredSquareCrop,
  decodeImageFile,
  encodeCroppedImage,
  ImageProcessingError,
  validateSourceImage,
  type ImageProcessingErrorCode,
} from '../../../core/media/imageProcessing';
import {
  MAX_AVATAR_BYTES,
  MAX_BANNER_BYTES,
  profileService,
  type ProfileData,
} from '../api/profileService';
import { AVATAR_PRESET, BANNER_PRESET } from './mediaPresets';

/**
 * Validates, crops, compresses and uploads a new avatar.
 *
 * Without a `crop` (settings flow, no crop UI) the largest centered square is
 * used, so the image is still re-encoded to 512×512 WebP instead of uploading
 * the raw file.
 */
export async function uploadAvatarFromFile(
  file: File,
  crop?: CropRect | null,
  onProgress?: (percent: number) => void,
): Promise<ProfileData> {
  validateSourceImage(file);
  const image = await decodeImageFile(file);
  const prepared = await encodeCroppedImage(
    image,
    crop ?? centeredSquareCrop(image),
    AVATAR_PRESET,
  );
  if (prepared.size > MAX_AVATAR_BYTES) {
    throw new ImageProcessingError('too_large');
  }
  return profileService.uploadAvatar(prepared, onProgress);
}

/** Validates, crops, compresses and uploads a new banner (profile cover). */
export async function uploadBannerFromFile(
  file: File,
  crop: CropRect,
  onProgress?: (percent: number) => void,
): Promise<ProfileData> {
  validateSourceImage(file);
  const image = await decodeImageFile(file);
  const prepared = await encodeCroppedImage(image, crop, BANNER_PRESET);
  if (prepared.size > MAX_BANNER_BYTES) {
    throw new ImageProcessingError('too_large');
  }
  return profileService.uploadBanner(prepared, onProgress);
}

/** i18n key per preparation error code. */
const MEDIA_ERROR_KEYS: Record<ImageProcessingErrorCode, string> = {
  unsupported_type: 'profile.media.error.type',
  too_large: 'profile.media.error.too_large',
  decode_failed: 'profile.media.error.decode',
  encode_failed: 'profile.media.error.encode',
  canvas_unsupported: 'profile.media.error.unsupported',
};

/**
 * User-facing message of a failed pipeline: preparation errors map to i18n,
 * server errors keep their backend message, everything else falls back to the
 * generic upload error. Returns `null` when there is no error.
 */
export function mediaErrorMessage(
  error: unknown,
  t: (key: string) => string,
): string | null {
  if (error === null || error === undefined) return null;
  if (error instanceof ImageProcessingError) {
    return t(MEDIA_ERROR_KEYS[error.code]);
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return t('profile.media.error.upload');
}

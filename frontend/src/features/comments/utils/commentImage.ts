/**
 * Comment attachment preparation: validate the picked file, decode it and
 * re-encode it through the shared media pipeline (`core/media/imageProcessing`)
 * with the comment preset — long edge ≤ 1600 px, WebP quality 0.85 (JPEG
 * fallback in browsers without a WebP encoder). The output is far below every
 * upload limit while staying crisp on desktop widths.
 */

import {
  decodeImageFile,
  encodeCroppedImage,
  ImageProcessingError,
  validateSourceImage,
  type EncodePreset,
  type ImageProcessingErrorCode,
} from '../../../core/media/imageProcessing';

/** Comment output: long edge ≤ 1600 px, WebP quality 0.85. */
export const COMMENT_IMAGE_PRESET: EncodePreset = { maxWidth: 1600, maxHeight: 1600, quality: 0.85 };

/**
 * Validates, decodes and compresses a picked comment image (no crop: the
 * whole frame is scaled into the preset bounds).
 *
 * @throws {ImageProcessingError} typed preparation failures.
 */
export async function prepareCommentImage(file: File): Promise<File> {
  validateSourceImage(file);
  const image = await decodeImageFile(file);
  return encodeCroppedImage(
    image,
    { x: 0, y: 0, width: image.width, height: image.height },
    COMMENT_IMAGE_PRESET,
  );
}

/** i18n key per preparation error code (comments wording). */
const COMMENT_IMAGE_ERROR_KEYS: Record<ImageProcessingErrorCode, string> = {
  unsupported_type: 'comments.error.image_type',
  too_large: 'comments.error.image_size',
  decode_failed: 'comments.error.image_process',
  encode_failed: 'comments.error.image_process',
  canvas_unsupported: 'comments.error.image_process',
};

/**
 * User-facing message for a failed attachment pipeline: typed preparation
 * errors map to i18n, anything else keeps a sane server/transport message and
 * falls back to the generic upload error.
 */
export function commentImageErrorMessage(
  error: unknown,
  t: (key: string) => string,
): string {
  if (error instanceof ImageProcessingError) {
    return t(COMMENT_IMAGE_ERROR_KEYS[error.code]);
  }
  if (error instanceof Error && error.message && !error.message.startsWith('<')) {
    return error.message;
  }
  return t('comments.error.image_upload');
}

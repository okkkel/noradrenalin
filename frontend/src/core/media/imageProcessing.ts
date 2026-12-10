/**
 * Client-side image preparation shared by every upload pipeline (profile
 * avatar/banner, comment attachments).
 *
 * Pipeline: `validateSourceImage` (type/size, typed error codes) →
 * `decodeImageFile` (object URL → `HTMLImageElement`) → `encodeCroppedImage`
 * (canvas re-encode of the wanted source rect, WebP with JPEG fallback). The
 * per-use-case output constraints live in its own `EncodePreset` (see
 * `features/profile/utils/mediaPresets.ts` and
 * `features/comments/utils/commentImage.ts`). All canvas / object-URL access
 * is inside functions so importing this module never touches browser APIs
 * (jsdom-safe); components mock this module wholesale.
 */

/** Accepted source MIME types (mirrors the backend allow-list). */
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Maximum source file size accepted by the picker (8 MB, mirrors the largest
 * backend limit). The re-encode shrinks the image far below the per-media
 * upload limits, so the source cap is purely an early UX guard.
 */
export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;

/** Failure codes of the local preparation steps; components map them to i18n. */
export type ImageProcessingErrorCode =
  | 'unsupported_type'
  | 'too_large'
  | 'decode_failed'
  | 'encode_failed'
  | 'canvas_unsupported';

/** Typed error of the image preparation steps. */
export class ImageProcessingError extends Error {
  readonly code: ImageProcessingErrorCode;

  constructor(code: ImageProcessingErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'ImageProcessingError';
    this.code = code;
  }
}

/** Output constraints of one media kind. */
export interface EncodePreset {
  /** Maximum output width in pixels (never upscales beyond the crop). */
  maxWidth: number;
  /** Maximum output height in pixels (never upscales beyond the crop). */
  maxHeight: number;
  /** Encoder quality for the lossy WebP/JPEG encode (0–1). */
  quality: number;
}

/** Lowercases the MIME type and drops parameters (`image/jpeg; charset=…`). */
export function normalizeContentType(type: string | undefined): string {
  return (type ?? '').split(';')[0].trim().toLowerCase();
}

/**
 * Validates the picked file before any decoding happens.
 *
 * @throws {ImageProcessingError} `unsupported_type` / `too_large`.
 */
export function validateSourceImage(file: File): void {
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(normalizeContentType(file.type))) {
    throw new ImageProcessingError('unsupported_type');
  }
  if (file.size <= 0 || file.size > MAX_SOURCE_BYTES) {
    throw new ImageProcessingError('too_large');
  }
}

/**
 * Output size of a crop: the crop rect scaled down into the preset bounds
 * (never upscaled — a small crop stays small instead of looking blurry).
 */
export function computeTargetSize(
  crop: { width: number; height: number },
  preset: EncodePreset,
): { width: number; height: number } {
  const scale = Math.min(1, preset.maxWidth / crop.width, preset.maxHeight / crop.height);
  return {
    width: Math.max(1, Math.round(crop.width * scale)),
    height: Math.max(1, Math.round(crop.height * scale)),
  };
}

/**
 * Largest centered square of an image.
 *
 * Used by avatar flows without an interactive crop (settings page): the
 * output is square, so the source should be cropped the same way instead of
 * squashing the whole image into a square.
 */
export function centeredSquareCrop(image: {
  width: number;
  height: number;
}): { x: number; y: number; width: number; height: number } {
  const side = Math.min(image.width, image.height);
  return {
    x: Math.max(0, Math.round((image.width - side) / 2)),
    y: Math.max(0, Math.round((image.height - side) / 2)),
    width: side,
    height: side,
  };
}

/**
 * Decodes a picked file into a detached image element.
 *
 * @throws {ImageProcessingError} `decode_failed` / `canvas_unsupported`.
 */
export function decodeImageFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof URL.createObjectURL !== 'function') {
      reject(new ImageProcessingError('canvas_unsupported'));
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new ImageProcessingError('decode_failed'));
    };
    image.src = url;
  });
}

/** Promise wrapper around the callback-based `canvas.toBlob`. */
function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Crops and re-encodes the image on a canvas.
 *
 * Tries WebP first; if the browser cannot encode it (null blob or a PNG
 * fallback), retries as JPEG. The returned `File` is ready for the presign
 * upload (name/type/size reflect the encoder output).
 *
 * @throws {ImageProcessingError} `canvas_unsupported` / `encode_failed`.
 */
export async function encodeCroppedImage(
  image: CanvasImageSource & { width: number; height: number },
  crop: { x: number; y: number; width: number; height: number },
  preset: EncodePreset,
): Promise<File> {
  const canvas = document.createElement('canvas');
  // jsdom (and very old browsers) have no encoder at all — fail typed instead
  // of crashing on `getContext`.
  if (typeof canvas.toBlob !== 'function' || typeof canvas.getContext !== 'function') {
    throw new ImageProcessingError('canvas_unsupported');
  }

  const target = computeTargetSize(crop, preset);
  canvas.width = target.width;
  canvas.height = target.height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new ImageProcessingError('canvas_unsupported');
  }
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, target.width, target.height);

  let blob = await canvasToBlob(canvas, 'image/webp', preset.quality);
  if (!blob || (blob.type !== 'image/webp' && blob.type !== 'image/jpeg')) {
    blob = await canvasToBlob(canvas, 'image/jpeg', preset.quality);
  }
  if (!blob) {
    throw new ImageProcessingError('encode_failed');
  }

  const type = blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  const extension = type === 'image/webp' ? 'webp' : 'jpg';
  return new File([blob], `upload-${Date.now()}.${extension}`, { type });
}

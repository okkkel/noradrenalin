/**
 * Pure file helpers of the upload feature (validation, titles, hashtags).
 */

/**
 * Maximum accepted file size.
 *
 * Must match `MAX_FILE_SIZE_MB` on the backend (100 MB default). Keeping the
 * client limit in sync avoids uploading gigabytes only to get a 413.
 */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** MIME types accepted by the upload form. */
export const ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
];

export interface FileValidationResult {
  valid: boolean;
  /** i18n key of the validation error (`upload.file.error.*`). */
  errorKey?: string;
}

/** Validates type and size of a selected video file. */
export function validateVideoFile(file: File): FileValidationResult {
  if (!ALLOWED_VIDEO_TYPES.includes(file.type)) {
    return {
      valid: false,
      errorKey: 'upload.file.error.type',
    };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { valid: false, errorKey: 'upload.file.error.size' };
  }
  return { valid: true };
}

/** Derives a default title from the file name (without extension). */
export function defaultTitleFromFilename(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '');
}

/** Lowercases, trims and de-duplicates hashtags, always keeping the leading `#`. */
export function normalizeHashtags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim().replace(/^#+/, '');
    if (!trimmed) continue;
    const normalized = `#${trimmed.toLowerCase()}`;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

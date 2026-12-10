/**
 * Maps upload failures to localized, actionable messages.
 *
 * The backend returns a stable `code` next to its human-readable error text
 * (e.g. `insufficient_storage` when the storage quota is exhausted). Known
 * codes are translated here so the UI never shows raw API internals like
 * `storage quota of 7000 MB is exhausted`. Unknown codes keep the server
 * message, and transport failures get a network hint.
 */

import type { I18nContextValue } from '../../core/i18n';
import { UploadApiError } from './api';

/** Backend/transport codes with a dedicated i18n message. */
const UPLOAD_ERROR_KEYS: Record<string, string> = {
  insufficient_storage: 'upload.error.insufficient_storage',
  too_many_requests: 'upload.error.too_many_requests',
  payload_too_large: 'upload.error.payload_too_large',
  unsupported_content_type: 'upload.error.unsupported_content_type',
  queue_full: 'upload.error.queue_full',
  session_invalid: 'upload.error.session_invalid',
  not_found: 'upload.error.session_invalid',
  invalid_payload: 'upload.error.invalid_payload',
  part_failed: 'upload.error.part_failed',
  internal_error: 'upload.error.internal_error',
  content_rejected: 'upload.error.content_rejected',
  invalid_token: 'upload.error.unauthorized',
  invalid_refresh_token: 'upload.error.unauthorized',
  forbidden: 'upload.error.unauthorized',
};

/**
 * User-facing message for a failed upload.
 *
 * @param error Failure thrown by the upload layer.
 * @param t Translation function of the current language.
 */
export function uploadErrorMessage(
  error: unknown,
  t: I18nContextValue['t'],
): string {
  if (error instanceof UploadApiError) {
    const key = UPLOAD_ERROR_KEYS[error.code];
    if (key) return t(key);
    if (error.message) return error.message;
  }
  if (error instanceof TypeError) {
    return t('upload.error.network');
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return t('upload.error.generic');
}

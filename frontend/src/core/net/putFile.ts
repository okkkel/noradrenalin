/**
 * Raw-body PUT upload shared by every presign flow (profile avatar/banner,
 * comment attachments).
 *
 * Uses `XMLHttpRequest` because `fetch` cannot report upload progress.
 * Presigned S3/R2 URLs must NOT receive an `Authorization` header (the
 * signature covers a plain PUT) and must not use credentials; local fallback
 * URLs are backend routes and require the Bearer token plus credentials.
 *
 * The presign call itself goes through the API client, so token refresh
 * happened there already.
 */

import { getAccessToken } from '../api-client';

/** Extracts a human-readable message from a JSON `{ "error": … }` body. */
function uploadErrorMessage(body: string, fallback: string): string {
  const trimmed = body.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown };
    if (parsed && typeof parsed.error === 'string' && parsed.error) {
      return parsed.error;
    }
  } catch {
    // Not JSON — fall through to the raw body.
  }
  return trimmed;
}

/**
 * Uploads a file to a presigned (or local fallback) URL with progress.
 *
 * Resolves on any 2xx; rejects with an `Error` carrying the server message
 * (or a generic one) on HTTP/network failures.
 */
export function putFile(
  uploadUrl: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const isLocal = uploadUrl.startsWith('/');

    xhr.open('PUT', uploadUrl);
    xhr.withCredentials = isLocal;
    if (isLocal) {
      const token = getAccessToken();
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
    }
    if (file.type) {
      xhr.setRequestHeader('Content-Type', file.type);
    }

    xhr.upload.onprogress = (event) => {
      if (onProgress && event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      reject(new Error(uploadErrorMessage(xhr.responseText, 'Upload failed')));
    };

    xhr.onerror = () => reject(new Error('Upload failed'));

    xhr.send(file);
  });
}

import { apiClient, getAccessToken, setAccessToken } from '../../../core/api-client';
import { logger } from '../../../core/logger';
import type { ApiResult } from '../../../core/types';

/**
 * Feature-local save endpoints (`POST`/`DELETE /api/videos/{id}/save`).
 *
 * `features/interactions/api.ts` is out of this agent's ownership scope, so
 * the delete helper mirrors its behaviour (Bearer token, one refresh retry on
 * 401) in a small dedicated module for the rail's save toggle.
 */

/** Response of `POST/DELETE /api/videos/{id}/save` (idempotent). */
export interface SaveResponse {
  saved: boolean;
  /**
   * Total number of saves, when the backend delivers it (camelCase, integer).
   * Optional: the rail keeps its optimistic counter when the field is absent.
   */
  savesCount?: number;
}

/** Builds headers with the stored access token (when present). */
function authHeaders(): Headers {
  const headers = new Headers();
  const token = getAccessToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return headers;
}

/** Attempts a token refresh via the HttpOnly refresh cookie. */
async function tryRefresh(): Promise<boolean> {
  const response = await fetch('/api/auth/refresh', {
    method: 'POST',
    credentials: 'include',
  });
  if (!response.ok) {
    setAccessToken(null);
    return false;
  }
  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    setAccessToken(null);
    return false;
  }
  setAccessToken(data.access_token);
  return true;
}

/** Parses a response into the shared `ApiResult` shape. */
async function parseResponse<T>(response: Response): Promise<ApiResult<T>> {
  if (response.ok) {
    if (response.status === 204) {
      return { ok: true, data: undefined as T };
    }
    return { ok: true, data: (await response.json()) as T };
  }
  const message = await response.text();
  return {
    ok: false,
    error: {
      code: response.status.toString(),
      message,
      statusCode: response.status,
    },
  };
}

/** DELETE with Bearer token and a single retry after a successful refresh. */
async function deleteRequest(path: string): Promise<ApiResult<SaveResponse>> {
  const send = () =>
    fetch(path, {
      method: 'DELETE',
      headers: authHeaders(),
      credentials: 'include',
    });

  let response = await send();
  if (response.status === 401 && (await tryRefresh())) {
    logger.debug('Save API retry after token refresh', { path });
    response = await send();
  }
  return parseResponse<SaveResponse>(response);
}

/** API client for the bookmark/save endpoints (all JWT-protected). */
export const saveApi = {
  /** Saves a video (idempotent). */
  async save(videoId: string): Promise<ApiResult<SaveResponse>> {
    return apiClient.post<SaveResponse>(`/api/videos/${encodeURIComponent(videoId)}/save`, {});
  },

  /** Removes the viewer's save (idempotent). */
  async unsave(videoId: string): Promise<ApiResult<SaveResponse>> {
    return deleteRequest(`/api/videos/${encodeURIComponent(videoId)}/save`);
  },
};

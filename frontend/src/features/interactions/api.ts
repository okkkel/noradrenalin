import { apiClient, getAccessToken, setAccessToken } from '../../core/api-client';
import { logger } from '../../core/logger';
import type { ApiResult } from '../../core/types';
import type {
  ReactionResponse,
  ShareResponse,
  VideoStatsResponse,
  ViewCountResponse,
} from './types';

/**
 * Feature-local DELETE helper.
 *
 * The shared `apiClient` (core) exposes get/post/put only and core files are
 * frozen for this wave, so this mirrors its behavior instead: Bearer token,
 * and a single retry after a successful refresh when the server answers 401.
 */
async function deleteRequest<T>(path: string): Promise<ApiResult<T>> {
  const send = () =>
    fetch(path, {
      method: 'DELETE',
      headers: authHeaders(),
      credentials: 'include',
    });

  let response = await send();
  if (response.status === 401 && (await tryRefresh())) {
    logger.debug('Interactions API retry after token refresh', { path });
    response = await send();
  }
  return parseResponse<T>(response);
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

/** API client for the interactions endpoints (all JWT-protected). */
export const interactionsApi = {
  /** Records a like (idempotent; clears a dislike server-side). */
  async like(videoId: string): Promise<ApiResult<ReactionResponse>> {
    return apiClient.post<ReactionResponse>(`/api/videos/${videoId}/like`, {});
  },

  /** Removes the viewer's like (idempotent). */
  async unlike(videoId: string): Promise<ApiResult<ReactionResponse>> {
    return deleteRequest<ReactionResponse>(`/api/videos/${videoId}/like`);
  },

  /** Records a dislike (idempotent; clears a like server-side). */
  async dislike(videoId: string): Promise<ApiResult<ReactionResponse>> {
    return apiClient.post<ReactionResponse>(`/api/videos/${videoId}/dislike`, {});
  },

  /** Removes the viewer's dislike (idempotent). */
  async undislike(videoId: string): Promise<ApiResult<ReactionResponse>> {
    return deleteRequest<ReactionResponse>(`/api/videos/${videoId}/dislike`);
  },

  /** Records a share and returns the new count plus the share URL. */
  async share(videoId: string): Promise<ApiResult<ShareResponse>> {
    return apiClient.post<ShareResponse>(`/api/videos/${videoId}/share`, {});
  },

  /** Registers a view (server-side dedup window; safe to call per session). */
  async registerView(videoId: string): Promise<ApiResult<ViewCountResponse>> {
    return apiClient.post<ViewCountResponse>(`/api/videos/${videoId}/view`, {});
  },

  /** Loads the full interaction snapshot for the current viewer. */
  async getStats(videoId: string): Promise<ApiResult<VideoStatsResponse>> {
    return apiClient.get<VideoStatsResponse>(`/api/videos/${videoId}/stats`);
  },
};

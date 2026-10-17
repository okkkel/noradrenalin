import { apiClient, getAccessToken, setAccessToken } from '../../../core/api-client';
import { logger } from '../../../core/logger';
import type { ApiResult } from '../../../core/types';

/** Direct-message policy (`user_settings.dm_policy`). */
export type DmPolicy = 'everyone' | 'friends' | 'nobody';

/** Response of `GET/PUT /api/users/me/settings`. */
export interface UserSettingsDto {
  privateAccount: boolean;
  dmPolicy: DmPolicy;
  allowDownloads: boolean;
  notifyPush: boolean;
  notifyEmail: boolean;
  notifyMentions: boolean;
  /** Playback preference: start videos muted. */
  autoplayMuted: boolean;
  /** Playback preference: videos start playing automatically in feeds. */
  autoplay: boolean;
  /** Playback preference: repeat the current video when it ends. */
  loop: boolean;
}

/** Partial update of `PUT /api/users/me/settings` (omitted fields unchanged). */
export type UpdateSettingsPatch = Partial<UserSettingsDto>;

const REFRESH_PATH = '/api/auth/refresh';

/** Extracts a human-readable message from a JSON `{ "error": … }` body. */
function errorMessage(body: string, fallback: string): string {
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

/** Unwraps an `ApiResult`, throwing the server message on failure. */
function unwrap<T>(result: ApiResult<T>): T {
  if (!result.ok) {
    throw new Error(
      errorMessage(result.error.message, `Request failed (${result.error.statusCode})`)
    );
  }
  return result.data;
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

/** Refreshes the access token via the HttpOnly refresh cookie (mirrors `apiClient`). */
async function refreshAccessToken(): Promise<boolean> {
  const response = await fetch(REFRESH_PATH, { method: 'POST', credentials: 'include' });
  if (!response.ok) {
    setAccessToken(null);
    return false;
  }
  const body = (await response.json()) as { access_token?: string };
  if (!body.access_token) {
    setAccessToken(null);
    return false;
  }
  setAccessToken(body.access_token);
  return true;
}

/**
 * JSON request with the same 401-refresh-retry behaviour as `apiClient`.
 *
 * `core/api-client.ts` is frozen for this wave (no JSON-bearing PUT, no
 * DELETE), so the settings feature uses this local helper.
 */
async function jsonRequest<T>(
  method: 'PUT' | 'DELETE',
  path: string,
  body?: string,
): Promise<T> {
  const send = (): Promise<Response> => {
    const headers = authHeaders();
    if (body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(path, {
      method,
      credentials: 'include',
      headers,
      ...(body === undefined ? {} : { body }),
    });
  };

  let response = await send();
  if (response.status === 401 && (await refreshAccessToken())) {
    logger.debug('[Swipe] settingsService', 'Retrying after token refresh', { path });
    response = await send();
  }

  if (!response.ok) {
    throw new Error(errorMessage(await response.text(), `Request failed (${response.status})`));
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

/** API client for the account settings endpoints (all JWT-protected). */
export const settingsService = {
  /** Loads the current user's settings (defaults are created server-side). */
  async fetchSettings(): Promise<UserSettingsDto> {
    return unwrap(await apiClient.get<UserSettingsDto>('/api/users/me/settings'));
  },

  /** Partial settings update; returns the full stored settings. */
  async updateSettings(patch: UpdateSettingsPatch): Promise<UserSettingsDto> {
    return jsonRequest<UserSettingsDto>('PUT', '/api/users/me/settings', JSON.stringify(patch));
  },

  /**
   * Changes the password (`POST /api/users/me/password`, 204).
   *
   * Only available for password-based accounts; the backend revokes all
   * refresh tokens after a successful change (other sessions are signed out).
   */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    return unwrap(
      await apiClient.post<void>('/api/users/me/password', { currentPassword, newPassword })
    );
  },

  /**
   * Soft-deletes the account (`DELETE /api/users/me`, 204).
   *
   * Password-based accounts must pass their password; Google-only accounts
   * delete without one.
   */
  async deleteAccount(password?: string): Promise<void> {
    const body = password ? JSON.stringify({ password }) : undefined;
    return jsonRequest<void>('DELETE', '/api/users/me', body);
  },
};

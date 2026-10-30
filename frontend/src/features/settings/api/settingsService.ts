import { apiClient } from '../../../core/api-client';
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

/**
 * JSON-body `PUT` through the shared client.
 *
 * `apiClient.put` forwards a raw `BodyInit`, so the JSON content type is set
 * here; the 401-refresh-retry behaviour comes from the shared client.
 */
function putJson<T>(path: string, body: unknown): Promise<ApiResult<T>> {
  return apiClient.put<T>(path, JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  });
}

/** API client for the account settings endpoints (all JWT-protected). */
export const settingsService = {
  /** Loads the current user's settings (defaults are created server-side). */
  async fetchSettings(): Promise<UserSettingsDto> {
    return unwrap(await apiClient.get<UserSettingsDto>('/api/users/me/settings'));
  },

  /** Partial settings update; returns the full stored settings. */
  async updateSettings(patch: UpdateSettingsPatch): Promise<UserSettingsDto> {
    return unwrap(await putJson<UserSettingsDto>('/api/users/me/settings', patch));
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
    return unwrap(await apiClient.delete<void>('/api/users/me', password ? { password } : undefined));
  },
};

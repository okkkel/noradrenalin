import { apiClient, getAccessToken, setAccessToken } from '../../../core/api-client';
import { logger } from '../../../core/logger';
import type { ApiResult, Video } from '../../../core/types';
import type { UserProfile } from '../../../core/auth/types/auth.types';

/**
 * Profile view model used by {@link useProfile} and the profile page.
 *
 * `likesCount`, `hasPassword` and `isFollowing` are wave-2 additions of the
 * backend `UserProfile` DTO; `core/auth/types/auth.types.ts` (frozen) does not
 * know them yet, so {@link toProfileData} reads them through a cast.
 */
export interface ProfileData {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  email: string | null;
  videosCount: number;
  followersCount: number;
  followingCount: number;
  /** Sum of likes across the user's videos (P1 profile stat). */
  likesCount: number;
  /** Whether the current viewer follows this user. */
  isFollowing: boolean;
  /** Whether a password login exists (meaningful on the own profile only). */
  hasPassword: boolean;
}

/** Partial profile update of `PATCH /api/users/me` (omitted fields unchanged). */
export interface UpdateProfilePatch {
  displayName?: string;
  username?: string;
  /** `null` clears the bio. */
  bio?: string | null;
  /** `null` clears the avatar. */
  avatarUrl?: string | null;
}

/** One page of `GET /api/users/me/saved` / `.../liked`. */
export interface VideoListPage {
  videos: Video[];
  nextCursor: string | null;
}

/** Response of `POST /api/users/me/avatar/presign`. */
export interface AvatarPresignResponse {
  mode: 'local' | 'remote';
  /** Presigned S3 URL (remote) or local backend PUT path (local). */
  uploadUrl: string | null;
  key: string;
  publicUrl: string;
}

/** Accepted avatar MIME types (mirrors the backend validation). */
export const ALLOWED_AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Maximum avatar size in bytes (5 MB). */
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

const REFRESH_PATH = '/api/auth/refresh';

/** Backend `UserProfile` with the wave-2 additions the frozen core type lacks. */
type UserProfileWithWave2 = UserProfile & {
  isFollowing?: boolean;
  likesCount?: number;
  hasPassword?: boolean;
};

/** Maps the backend `UserProfile` payload onto the view model. */
function toProfileData(source: UserProfileWithWave2): ProfileData {
  return {
    id: source.id,
    username: source.username,
    displayName: source.displayName,
    avatarUrl: source.avatarUrl,
    bio: source.bio ?? null,
    email: source.email ?? null,
    videosCount: source.videosCount,
    followersCount: source.followersCount ?? 0,
    followingCount: source.followingCount ?? 0,
    likesCount: source.likesCount ?? 0,
    isFollowing: source.isFollowing ?? false,
    hasPassword: source.hasPassword ?? false,
  };
}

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
 * `core/api-client.ts` is frozen for this wave and exposes no PATCH/DELETE,
 * so the profile feature uses this small local helper for those verbs.
 */
async function jsonRequest<T>(
  method: 'PATCH' | 'DELETE',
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
    logger.debug('[Swipe] profileService', 'Retrying after token refresh', { path });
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

/** GET helper that unwraps `ApiResult` and throws on failure. */
async function getJson<T>(path: string): Promise<T> {
  return unwrap(await apiClient.get<T>(path));
}

/** POST helper that unwraps `ApiResult` and throws on failure. */
async function postJson<T>(path: string, body?: unknown): Promise<T> {
  return unwrap(await apiClient.post<T>(path, body));
}

/**
 * Uploads a file to a presigned (or local fallback) URL.
 *
 * Mirrors the comment-image flow: presigned S3 URLs must NOT receive an
 * Authorization header (the signature covers a plain PUT) and must not use
 * credentials; local fallback URLs are backend routes and require the token.
 */
function putFile(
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
      reject(new Error(errorMessage(xhr.responseText, 'Avatar upload failed')));
    };

    xhr.onerror = () => reject(new Error('Avatar upload failed'));

    xhr.send(file);
  });
}

/**
 * Normalizes the user-videos payload.
 *
 * `GET /api/users/me/videos` and `GET /api/users/{id}/videos` return
 * `{ videos, total }`, but `core/api/users.ts` still types them as `Video[]`
 * (frozen core file). This helper accepts both shapes.
 */
export function extractVideoList(data: unknown): Video[] {
  if (Array.isArray(data)) {
    return data as Video[];
  }
  if (data && typeof data === 'object') {
    const nested = (data as { videos?: unknown }).videos;
    if (Array.isArray(nested)) {
      return nested as Video[];
    }
  }
  return [];
}

/** Fetches the current user's profile (no videos). */
async function fetchMyProfile(): Promise<ProfileData> {
  return toProfileData(await getJson<UserProfileWithWave2>('/api/users/me'));
}

/** Fetches the current user's profile and videos in parallel. */
async function fetchOwnProfile(): Promise<{ profile: ProfileData; videos: Video[] }> {
  const [profile, videosPayload] = await Promise.all([
    fetchMyProfile(),
    getJson<unknown>('/api/users/me/videos').then(extractVideoList),
  ]);

  return { profile, videos: videosPayload };
}

/** Fetches another user's profile and public videos in parallel. */
async function fetchUserProfile(
  userId: string,
): Promise<{ profile: ProfileData; videos: Video[] }> {
  const [profile, videosPayload] = await Promise.all([
    getJson<UserProfileWithWave2>(`/api/users/${encodeURIComponent(userId)}`).then(toProfileData),
    getJson<unknown>(`/api/users/${encodeURIComponent(userId)}/videos`).then(extractVideoList),
  ]);

  return { profile, videos: videosPayload };
}

/** Applies a partial profile update and returns the fresh profile. */
async function updateProfile(patch: UpdateProfilePatch): Promise<ProfileData> {
  const updated = await jsonRequest<UserProfileWithWave2>('PATCH', '/api/users/me', JSON.stringify(patch));
  return toProfileData(updated);
}

/**
 * Uploads an avatar and persists it in one flow.
 *
 * 1. client-side type/size check, 2. `POST /api/users/me/avatar/presign`,
 * 3. PUT the file to the returned target, 4. `PATCH /api/users/me` with the
 * public URL. Returns the fresh profile.
 */
async function uploadAvatar(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<ProfileData> {
  const contentType = (file.type || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AVATAR_TYPES.includes(contentType)) {
    throw new Error('Avatar must be a JPEG, PNG or WebP image');
  }
  if (file.size <= 0 || file.size > MAX_AVATAR_BYTES) {
    throw new Error('Avatar must be 5 MB or smaller');
  }

  const presign = await postJson<AvatarPresignResponse>('/api/users/me/avatar/presign', {
    contentType,
    fileSize: file.size,
  });
  if (!presign.uploadUrl) {
    throw new Error('Avatar upload target is missing');
  }

  await putFile(presign.uploadUrl, file, onProgress);
  return updateProfile({ avatarUrl: presign.publicUrl });
}

/** One page of a keyset-paginated own video list (saved/liked). */
async function fetchVideoList(
  path: string,
  cursor?: string | null,
): Promise<VideoListPage> {
  const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return getJson<VideoListPage>(`${path}${suffix}`);
}

/** One page of the viewer's saved videos. */
async function fetchSavedVideos(cursor?: string | null): Promise<VideoListPage> {
  return fetchVideoList('/api/users/me/saved', cursor);
}

/** One page of the viewer's liked videos. */
async function fetchLikedVideos(cursor?: string | null): Promise<VideoListPage> {
  return fetchVideoList('/api/users/me/liked', cursor);
}

/** Changes the password of a password-based account (`POST /api/users/me/password`). */
async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await postJson<void>('/api/users/me/password', { currentPassword, newPassword });
}

/**
 * Soft-deletes the account (`DELETE /api/users/me`).
 *
 * Password-based accounts must send their password; Google-only accounts
 * delete with an empty body.
 */
async function deleteAccount(password?: string): Promise<void> {
  const body = password ? JSON.stringify({ password }) : undefined;
  await jsonRequest<void>('DELETE', '/api/users/me', body);
}

/** Service for profile data, avatar uploads, saved/liked lists and account ops. */
export const profileService = {
  fetchMyProfile,
  fetchOwnProfile,
  fetchUserProfile,
  updateProfile,
  uploadAvatar,
  fetchSavedVideos,
  fetchLikedVideos,
  changePassword,
  deleteAccount,
};

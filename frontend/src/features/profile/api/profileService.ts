import { apiClient } from '../../../core/api-client';
import { putFile } from '../../../core/net/putFile';
import type { ApiResult, Video } from '../../../core/types';
import type { UserProfile } from '../../../core/auth/types/auth.types';
import type { FollowStatus } from '../../friends/api/friends';

/**
 * Profile view model used by {@link useProfile} and the profile page.
 *
 * `likesCount`, `hasPassword` and `isFollowing` are wave-2 additions of the
 * backend `UserProfile` DTO; `followStatus` and `canViewContent` are the
 * top-5 private-account additions. `core/auth/types/auth.types.ts` (frozen)
 * does not know them yet, so {@link toProfileData} reads them through a cast.
 */
export interface ProfileData {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  /** Custom profile cover URL; `null` for the themed default gradient. */
  bannerUrl: string | null;
  bio: string | null;
  email: string | null;
  videosCount: number;
  followersCount: number;
  followingCount: number;
  /** Sum of likes across the user's videos (P1 profile stat). */
  likesCount: number;
  /** Whether the current viewer follows this user. */
  isFollowing: boolean;
  /** Viewer-relative follow state (`none` | `following` | `requested` | `incoming`). */
  followStatus: FollowStatus;
  /** `false` when a private account hides bio/videos from the viewer. */
  canViewContent: boolean;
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
  /** `null` clears the banner (previous behaviour for older servers: omitted). */
  bannerUrl?: string | null;
}

/** One page of `GET /api/users/me/saved` / `.../liked`. */
export interface VideoListPage {
  videos: Video[];
  nextCursor: string | null;
}

/** Shared response of `…/avatar/presign` and `…/banner/presign`. */
export interface MediaPresignResponse {
  mode: 'local' | 'remote';
  /** Presigned S3 URL (remote) or local backend PUT path (local). */
  uploadUrl: string | null;
  key: string;
  publicUrl: string;
}

/** Response of `POST /api/users/me/avatar/presign`. */
export type AvatarPresignResponse = MediaPresignResponse;

/** Response of `POST /api/users/me/banner/presign`. */
export type BannerPresignResponse = MediaPresignResponse;

/** Accepted avatar/banner MIME types (mirrors the backend validation). */
export const ALLOWED_AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Accepted banner MIME types (same set as the avatar). */
export const ALLOWED_BANNER_TYPES = ALLOWED_AVATAR_TYPES;
/** Maximum avatar size in bytes (5 MB). */
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
/** Maximum banner size in bytes (8 MB). */
export const MAX_BANNER_BYTES = 8 * 1024 * 1024;

/** Backend `UserProfile` with the wave-2 additions the frozen core type lacks. */
type UserProfileWithWave2 = UserProfile & {
  isFollowing?: boolean;
  likesCount?: number;
  hasPassword?: boolean;
  /** Custom cover (wave "banner"); absent on older frozen payloads. */
  bannerUrl?: string | null;
  /** Private-account additions (top-5); absent on older payloads. */
  followStatus?: FollowStatus;
  canViewContent?: boolean;
};

/** Maps the backend `UserProfile` payload onto the view model. */
function toProfileData(source: UserProfileWithWave2): ProfileData {
  return {
    id: source.id,
    username: source.username,
    displayName: source.displayName,
    avatarUrl: source.avatarUrl,
    bannerUrl: source.bannerUrl ?? null,
    bio: source.bio ?? null,
    email: source.email ?? null,
    videosCount: source.videosCount,
    followersCount: source.followersCount ?? 0,
    followingCount: source.followingCount ?? 0,
    likesCount: source.likesCount ?? 0,
    isFollowing: source.isFollowing ?? false,
    followStatus: source.followStatus ?? (source.isFollowing ? 'following' : 'none'),
    canViewContent: source.canViewContent ?? true,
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

/** GET helper that unwraps `ApiResult` and throws on failure. */
async function getJson<T>(path: string): Promise<T> {
  return unwrap(await apiClient.get<T>(path));
}

/** POST helper that unwraps `ApiResult` and throws on failure. */
async function postJson<T>(path: string, body?: unknown): Promise<T> {
  return unwrap(await apiClient.post<T>(path, body));
}

/** PATCH helper that unwraps `ApiResult` and throws on failure. */
async function patchJson<T>(path: string, body?: unknown): Promise<T> {
  return unwrap(await apiClient.patch<T>(path, body));
}

/** DELETE helper that unwraps `ApiResult` and throws on failure. */
async function deleteJson<T>(path: string, body?: unknown): Promise<T> {
  return unwrap(await apiClient.delete<T>(path, body));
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
  const updated = await patchJson<UserProfileWithWave2>('/api/users/me', patch);
  return toProfileData(updated);
}

/**
 * Shared avatar/banner upload: client-side type/size check, presign, PUT to
 * the returned target and persist via `PATCH /api/users/me`.
 *
 * The files reaching this helper are already cropped + re-encoded by
 * `mediaUpload.ts`; the checks mirror the backend contract as a last line of
 * defence.
 */
async function uploadMedia(
  presignPath: string,
  file: File,
  allowedTypes: readonly string[],
  maxBytes: number,
  patch: (publicUrl: string) => UpdateProfilePatch,
  onProgress?: (percent: number) => void,
): Promise<ProfileData> {
  const contentType = (file.type || '').split(';')[0].trim().toLowerCase();
  if (!allowedTypes.includes(contentType)) {
    throw new Error('Image must be a JPEG, PNG or WebP file');
  }
  if (file.size <= 0 || file.size > maxBytes) {
    throw new Error(`Image must be ${Math.round(maxBytes / (1024 * 1024))} MB or smaller`);
  }

  const presign = await postJson<MediaPresignResponse>(presignPath, {
    contentType,
    fileSize: file.size,
  });
  if (!presign.uploadUrl) {
    throw new Error('Upload target is missing');
  }

  await putFile(presign.uploadUrl, file, onProgress);
  return updateProfile(patch(presign.publicUrl));
}

/**
 * Uploads an avatar and persists it in one flow (crop + compression happen in
 * `mediaUpload.ts` before this call).
 */
async function uploadAvatar(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<ProfileData> {
  return uploadMedia(
    '/api/users/me/avatar/presign',
    file,
    ALLOWED_AVATAR_TYPES,
    MAX_AVATAR_BYTES,
    (publicUrl) => ({ avatarUrl: publicUrl }),
    onProgress,
  );
}

/**
 * Uploads a banner (custom profile cover) and persists it in one flow
 * (`PATCH /api/users/me { bannerUrl }`).
 */
async function uploadBanner(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<ProfileData> {
  return uploadMedia(
    '/api/users/me/banner/presign',
    file,
    ALLOWED_BANNER_TYPES,
    MAX_BANNER_BYTES,
    (publicUrl) => ({ bannerUrl: publicUrl }),
    onProgress,
  );
}

/** Clears the custom banner (`PATCH /api/users/me { bannerUrl: null }`). */
async function clearBanner(): Promise<ProfileData> {
  return updateProfile({ bannerUrl: null });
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

/**
 * Soft-deletes the account (`DELETE /api/users/me`).
 *
 * Password-based accounts must send their password; Google-only accounts
 * delete with an empty body.
 */
async function deleteAccount(password?: string): Promise<void> {
  await deleteJson<void>('/api/users/me', password ? { password } : undefined);
}

/** Service for profile data, avatar/banner uploads, saved/liked lists and account ops. */
export const profileService = {
  fetchMyProfile,
  fetchOwnProfile,
  fetchUserProfile,
  updateProfile,
  uploadAvatar,
  uploadBanner,
  clearBanner,
  fetchSavedVideos,
  fetchLikedVideos,
  deleteAccount,
};

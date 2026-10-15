import { apiClient, getAccessToken, setAccessToken } from '../../core/api-client';
import { logger } from '../../core/logger';
import type { ApiResult } from '../../core/types';
import type {
  CommentLikeResponse,
  CommentListResponse,
  CommentSort,
  CreateCommentRequest,
  CreateCommentResponse,
  ImagePresignRequest,
  ImagePresignResponse,
  UserSearchResult,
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
    logger.debug('Comments API retry after token refresh', { path });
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

/**
 * Uploads an image to a presigned (or local fallback) URL with progress.
 *
 * Uses `XMLHttpRequest` because `fetch` cannot report upload progress.
 * Presigned R2/S3 URLs must NOT receive an Authorization header (the
 * signature covers a plain PUT) and must not use credentials; local fallback
 * URLs are backend routes and require the Bearer token. The presign call
 * itself already went through `apiClient`, so token refresh happened there.
 */
export function uploadImage(
  uploadUrl: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<ApiResult<void>> {
  return new Promise((resolve) => {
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
        resolve({ ok: true, data: undefined });
        return;
      }
      resolve({
        ok: false,
        error: {
          code: xhr.status.toString(),
          message: xhr.responseText,
          statusCode: xhr.status,
        },
      });
    };

    xhr.onerror = () => {
      resolve({
        ok: false,
        error: { code: 'network', message: 'Image upload failed', statusCode: 0 },
      });
    };

    xhr.send(file);
  });
}

/** API client for the comments endpoints (all JWT-protected). */
export const commentsApi = {
  /** Loads one page of visible comments (cursor/sort aware). */
  async list(
    videoId: string,
    options: { cursor?: string | null; sort: CommentSort; limit: number },
  ): Promise<ApiResult<CommentListResponse>> {
    const params = new URLSearchParams({ sort: options.sort, limit: String(options.limit) });
    if (options.cursor) {
      params.set('cursor', options.cursor);
    }
    return apiClient.get<CommentListResponse>(
      `/api/videos/${videoId}/comments?${params.toString()}`,
    );
  },

  /** Creates a comment (optional image object key from the presign call). */
  async create(
    videoId: string,
    request: CreateCommentRequest,
  ): Promise<ApiResult<CreateCommentResponse>> {
    return apiClient.post<CreateCommentResponse>(`/api/videos/${videoId}/comments`, request);
  },

  /** Soft-deletes a comment (author only; idempotent, 204). */
  async remove(commentId: string): Promise<ApiResult<void>> {
    return deleteRequest<void>(`/api/comments/${commentId}`);
  },

  /** Likes a comment (idempotent). */
  async like(commentId: string): Promise<ApiResult<CommentLikeResponse>> {
    return apiClient.post<CommentLikeResponse>(`/api/comments/${commentId}/like`, {});
  },

  /** Removes the viewer's comment like (idempotent). */
  async unlike(commentId: string): Promise<ApiResult<CommentLikeResponse>> {
    return deleteRequest<CommentLikeResponse>(`/api/comments/${commentId}/like`);
  },

  /** Mints an object key + upload URL for a comment image. */
  async presignImage(request: ImagePresignRequest): Promise<ApiResult<ImagePresignResponse>> {
    return apiClient.post<ImagePresignResponse>('/api/comments/images/presign', request);
  },

  /** Uploads an image to the presigned URL (progress-aware XHR). */
  uploadImage,

  /** Mention autocomplete backed by agent A's user search (bare array). */
  async searchUsers(query: string): Promise<ApiResult<UserSearchResult[]>> {
    return apiClient.get<UserSearchResult[]>(`/api/users/search?q=${encodeURIComponent(query)}`);
  },
};

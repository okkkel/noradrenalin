import { apiClient } from '../../core/api-client';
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
 * API client for the comments endpoints (all JWT-protected).
 *
 * The raw-body upload of a prepared image goes through the shared
 * `core/net/putFile` helper (presigned URLs without auth, local fallback URLs
 * with the Bearer token); this module only speaks JSON.
 */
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

  /** Creates a comment (optional public image URL from the presign call). */
  async create(
    videoId: string,
    request: CreateCommentRequest,
  ): Promise<ApiResult<CreateCommentResponse>> {
    return apiClient.post<CreateCommentResponse>(`/api/videos/${videoId}/comments`, request);
  },

  /** Soft-deletes a comment (author only; idempotent, 204). */
  async remove(commentId: string): Promise<ApiResult<void>> {
    return apiClient.delete<void>(`/api/comments/${commentId}`);
  },

  /** Likes a comment (idempotent). */
  async like(commentId: string): Promise<ApiResult<CommentLikeResponse>> {
    return apiClient.post<CommentLikeResponse>(`/api/comments/${commentId}/like`, {});
  },

  /** Removes the viewer's comment like (idempotent). */
  async unlike(commentId: string): Promise<ApiResult<CommentLikeResponse>> {
    return apiClient.delete<CommentLikeResponse>(`/api/comments/${commentId}/like`);
  },

  /** Mints an object key + upload URL for a comment image. */
  async presignImage(request: ImagePresignRequest): Promise<ApiResult<ImagePresignResponse>> {
    return apiClient.post<ImagePresignResponse>('/api/comment-images/presign', request);
  },

  /** Mention autocomplete backed by agent A's user search (bare array). */
  async searchUsers(query: string): Promise<ApiResult<UserSearchResult[]>> {
    return apiClient.get<UserSearchResult[]>(`/api/users/search?q=${encodeURIComponent(query)}`);
  },
};

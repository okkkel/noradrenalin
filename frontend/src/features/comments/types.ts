import type { VideoAuthor } from '../../core/types';

/**
 * API DTOs for the comments feature.
 *
 * Wire shapes are frozen in `CONTRACTS.md` (camelCase, produced by the Rust
 * handlers in `backend/src/features/comments/types.rs`).
 */

/** A single comment as returned by the list/create endpoints. */
export interface Comment {
  id: string;
  videoId: string;
  author: VideoAuthor;
  body: string;
  imageUrl?: string | null;
  likeCount: number;
  liked: boolean;
  createdAt: string;
  parentId?: string | null;
  repliesCount: number;
}

/** Response of `GET /api/videos/{id}/comments`. */
export interface CommentListResponse {
  comments: Comment[];
  nextCursor: string | null;
}

/** Sort order of the comment list. */
export type CommentSort = 'new' | 'top';

/** Request body of `POST /api/videos/{id}/comments`. */
export interface CreateCommentRequest {
  body: string;
  parentId?: string | null;
  /** Object key from `POST /api/comments/images/presign`. */
  imageObjectKey?: string | null;
}

/** Response of `POST /api/videos/{id}/comments`. */
export interface CreateCommentResponse {
  comment: Comment;
  commentCount: number;
}

/** Response of `POST/DELETE /api/comments/{id}/like`. */
export interface CommentLikeResponse {
  likeCount: number;
  liked: boolean;
}

/** Request body of `POST /api/comments/images/presign`. */
export interface ImagePresignRequest {
  contentType: string;
  size: number;
}

/** Response of `POST /api/comments/images/presign`. */
export interface ImagePresignResponse {
  objectKey: string;
  uploadUrl: string;
  expiresIn: number;
}

/** One entry of agent A's `GET /api/users/search` (bare array). */
export interface UserSearchResult {
  id: string;
  username?: string | null;
  displayName: string;
  avatarUrl?: string | null;
}

/** Accepted image MIME types (mirrors the backend whitelist). */
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Maximum image size in bytes (mirrors the backend limit). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Minimum query length for the mention autocomplete (agent A's contract). */
export const MENTION_MIN_QUERY_LENGTH = 2;

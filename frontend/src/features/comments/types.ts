import type { VideoAuthor } from '../../core/types';

/**
 * API DTOs for the comments feature.
 *
 * Wire shapes are frozen in `CONTRACTS.md` (camelCase, produced by the Rust
 * handlers in `backend/src/features/comments/types.rs`); the comment-image
 * endpoints follow the frozen backend-agent contract:
 *
 * - `POST /api/comment-images/presign` `{ contentType, fileSize }` →
 *   `{ mode, uploadUrl, key, publicUrl }`
 * - `POST /api/videos/{id}/comments` `{ content, imageUrl? }` (text may be
 *   empty when an image is attached)
 * - comment DTOs carry `imageUrl: string | null`.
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
  /**
   * Client-only: object URL of the locally picked image, shown immediately
   * after posting until the server `imageUrl` is known. Never sent/parsed.
   */
  localImageUrl?: string | null;
  /**
   * Client-only: true while the attachment upload of this optimistic comment
   * runs; the row renders a quiet loading state until the swap.
   */
  imageUploading?: boolean;
}

/** Response of `GET /api/videos/{id}/comments`. */
export interface CommentListResponse {
  comments: Comment[];
  nextCursor: string | null;
}

/** Sort order of the comment list. */
export type CommentSort = 'new' | 'top';

/**
 * Request body of `POST /api/videos/{id}/comments`.
 *
 * `content` may be empty when `imageUrl` is set (image-only comment).
 */
export interface CreateCommentRequest {
  content: string;
  parentId?: string | null;
  /** Public URL returned by the presign call. */
  imageUrl?: string | null;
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

/** Request body of `POST /api/comment-images/presign`. */
export interface ImagePresignRequest {
  contentType: string;
  fileSize: number;
}

/** Response of `POST /api/comment-images/presign`. */
export interface ImagePresignResponse {
  mode: 'local' | 'remote';
  /** Presigned URL (remote) or local backend PUT path (local); may be null. */
  uploadUrl: string | null;
  /** Object key minted by the backend. */
  key: string;
  /** Public URL to persist on the comment. */
  publicUrl: string;
}

/** One entry of agent A's `GET /api/users/search` (bare array). */
export interface UserSearchResult {
  id: string;
  username?: string | null;
  displayName: string;
  avatarUrl?: string | null;
}

/** Minimum query length for the mention autocomplete (agent A's contract). */
export const MENTION_MIN_QUERY_LENGTH = 2;

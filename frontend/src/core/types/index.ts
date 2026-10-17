export interface User {
  name: string;
  handle: string;
  profileUrl: string;
}

export interface VideoAuthor {
  id: string;
  username?: string | null;
  displayName: string;
  avatarUrl?: string | null;
  isFollowing?: boolean;
}

export interface Video {
  id: string;
  title: string;
  description?: string | null;
  tags: string[];
  durationSeconds: number;
  thumbnailUrl?: string | null;
  streamUrl: string;
  shareUrl: string;
  author: VideoAuthor;
  createdAt: string;
  status: string;
  viewsCount?: number;
  likesCount?: number;
  commentCount?: number;
  shareCount?: number;
  /** Total saves (camelCase); delivered by the backend, optional until then. */
  savesCount?: number;
}

export interface FeedRequest {
  cursor?: string | null;
  limit?: number;
}

export interface FeedResponse {
  videos: Video[];
  nextCursor: string | null;
}

export interface InitiateUploadResponse {
  session_id: string;
  upload_id: string;
  object_key: string;
  part_size: number;
  part_count: number;
  parts: Array<{ part_number: number; url: string }>;
  local_mode: boolean;
}

export interface CompleteUploadRequest {
  session_id: string;
  parts: Array<{ part_number: number; etag: string }>;
  title: string;
  description?: string;
  hashtags: string[];
  visibility?: 'public' | 'private' | 'unlisted';
  allow_comments?: boolean;
  language?: string;
}

export type TelemetryEventType = 'view' | 'like' | 'unlike' | 'skip' | 'watch_time';

export interface TelemetryEvent {
  videoId: string;
  eventType: TelemetryEventType;
  watchTimeMs?: number;
  userId?: string;
  timestamp: number;
}

export interface TelemetryBatch {
  events: Array<{
    videoId: string;
    eventType: TelemetryEventType;
    watchTimeMs?: number;
    userId?: string;
  }>;
}

export interface CommentAuthor {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isVerified?: boolean;
}

export interface CommentData {
  id: string;
  author: CommentAuthor;
  text: string;
  timestamp: string;
  likesCount: number;
  isLiked: boolean;
  isAuthor?: boolean;
  repliesCount?: number;
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
        statusCode: number;
      };
    };

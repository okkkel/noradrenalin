/**
 * Types of the upload feature.
 *
 * Backend contract (agent C, wave 1):
 * - `upload_jobs.status` is `queued | processing | ready | rejected | failed`
 *   (the video row keeps `pending` for `queued`, see backend mapping).
 * - `GET /api/uploads/{videoId}/status` → `{ status, errorMessage, videoId }`.
 * - `POST /api/uploads/{videoId}/event-ticket` → `{ ticket, expiresAt }` and
 *   `GET /api/uploads/{videoId}/events?ticket=…` streams `event: status` frames
 *   with the same payload shape as the status endpoint.
 */

/** Status of the server-side upload job. */
export type UploadJobStatus = 'queued' | 'processing' | 'ready' | 'rejected' | 'failed';

/**
 * Client-side upload phase: the transport stages (`preparing`, `uploading`),
 * the job statuses mirrored from the server and `error` for transport failures
 * before a job exists.
 */
export type UploadPhase =
  | 'idle'
  | 'preparing'
  | 'uploading'
  | UploadJobStatus
  | 'error';

/** Payload of the status endpoint and of every `status` SSE event. */
export interface UploadStatusResponse {
  status: UploadJobStatus;
  errorMessage: string | null;
  videoId: string;
}

/** Response of `POST /api/videos/upload/initiate` (snake_case wire format). */
export interface InitiateUploadResponse {
  session_id: string;
  upload_id: string;
  object_key: string;
  part_size: number;
  part_count: number;
  parts: Array<{ part_number: number; url: string }>;
  local_mode: boolean;
}

/** One uploaded multipart part (snake_case wire format). */
export interface CompletedUploadPart {
  part_number: number;
  etag: string;
}

/** Request body of `POST /api/videos/upload/complete` (snake_case wire format). */
export interface CompleteUploadRequest {
  session_id: string;
  parts: CompletedUploadPart[];
  title: string;
  description?: string;
  hashtags: string[];
  visibility?: 'public' | 'private' | 'unlisted';
  allow_comments?: boolean;
  language?: string;
  category?: string;
  tags?: string;
}

/** Metadata sent with the complete call. */
export interface UploadMetadata {
  title: string;
  description?: string;
  hashtags: string[];
  visibility: 'public' | 'private' | 'unlisted';
  allowComments: boolean;
  /** Free-form category key (e.g. `pets`, `tech`). */
  category?: string;
  /** Comma-separated tag list as entered by the user. */
  tags?: string;
}

/** Subset of the created video returned by `complete` (snake_case wire format). */
export interface CompletedUploadVideo {
  id: string;
  status: string;
}

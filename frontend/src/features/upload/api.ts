/**
 * Upload API layer: multipart upload flow plus job status/event endpoints.
 *
 * Reuses the shared API client (auth header + token refresh). The multipart
 * protocol is unchanged from the wave-0 backend:
 * `initiate → PUT parts (or direct to R2) → complete → abort on failure`.
 */

import { apiClient } from '../../core/api-client';
import { openSseWithTicket, type SseConnection } from '../../core/net/sse';
import { logger } from '../../core/logger';
import type {
  CompleteUploadRequest,
  CompletedUploadPart,
  CompletedUploadVideo,
  InitiateUploadResponse,
  UploadMetadata,
  UploadStatusResponse,
} from './types';

/** Callbacks for tracking the transport progress of an upload. */
export interface UploadCallbacks {
  /** Called while the multipart session is being initiated. */
  onPreparing?: () => void;
  /** Called after each uploaded part. */
  onPartUploaded?: (partIndex: number, totalParts: number) => void;
  /** Called with the overall progress percentage (0-100). */
  onProgress?: (value: number) => void;
  /** Abort signal for cancellation. */
  signal?: AbortSignal;
}

/**
 * Upload failure carrying the backend's stable error code.
 *
 * The hook maps known codes (`insufficient_storage`, `too_many_requests`, …)
 * to localized, user-friendly messages instead of showing raw API text.
 */
export class UploadApiError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = 'UploadApiError';
    this.code = code;
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    const error = new Error('Upload aborted');
    error.name = 'AbortError';
    throw error;
  }
}

/**
 * Uploads a video file via the multipart protocol and returns the created video.
 *
 * @throws Error on transport failures; aborts the server-side session on error.
 */
export async function uploadVideo(
  file: File,
  metadata: UploadMetadata,
  callbacks: UploadCallbacks = {},
): Promise<CompletedUploadVideo> {
  const { signal } = callbacks;
  callbacks.onPreparing?.();
  throwIfAborted(signal);

  const initiated = await apiClient.post<InitiateUploadResponse>('/api/videos/upload/initiate', {
    filename: file.name,
    content_type: file.type || 'application/octet-stream',
    file_size: file.size,
  });
  if (!initiated.ok) {
    throw new UploadApiError(
      initiated.error.message || 'Could not start the upload',
      initiated.error.code,
    );
  }

  const session = initiated.data;
  const completedParts: CompletedUploadPart[] = [];

  try {
    for (let index = 0; index < session.parts.length; index += 1) {
      throwIfAborted(signal);

      const part = session.parts[index];
      const start = index * session.part_size;
      const body = file.slice(start, Math.min(start + session.part_size, file.size));

      if (session.local_mode) {
        const response = await apiClient.put<unknown>(
          `/api/videos/upload/local/${session.session_id}/${part.part_number}`,
          body,
          { signal },
        );
        if (!response.ok) {
          throw new UploadApiError(
            response.error.message || `Upload part ${part.part_number} failed`,
            response.error.code,
          );
        }
        completedParts.push({ part_number: part.part_number, etag: '' });
      } else {
        const response = await fetch(part.url, { method: 'PUT', body, signal });
        if (!response.ok) {
          throw new UploadApiError(
            `Upload part ${part.part_number} failed`,
            'part_failed',
          );
        }
        completedParts.push({
          part_number: part.part_number,
          etag: response.headers.get('ETag') ?? response.headers.get('etag') ?? '',
        });
      }

      callbacks.onPartUploaded?.(index + 1, session.parts.length);
      callbacks.onProgress?.(Math.round(((index + 1) / session.parts.length) * 100));
    }

    throwIfAborted(signal);
    const completeRequest: CompleteUploadRequest = {
      session_id: session.session_id,
      parts: completedParts,
      title: metadata.title,
      description: metadata.description,
      hashtags: metadata.hashtags,
      visibility: metadata.visibility,
      allow_comments: metadata.allowComments,
      category: metadata.category,
      tags: metadata.tags,
    };
    const completed = await apiClient.post<CompletedUploadVideo>(
      '/api/videos/upload/complete',
      completeRequest,
    );
    if (!completed.ok) {
      throw new UploadApiError(
        completed.error.message || 'Could not finish the upload',
        completed.error.code,
      );
    }
    return completed.data;
  } catch (error) {
    // Best effort: tear down the server-side session (unaffected by the client abort signal).
    const aborted = await apiClient.post('/api/videos/upload/abort', {
      session_id: session.session_id,
    });
    if (!aborted.ok) {
      logger.warn('upload: session abort failed', aborted.error.statusCode);
    }
    throw error;
  }
}

/** `GET /api/uploads/{videoId}/status` — one-shot status snapshot. */
export async function fetchUploadStatus(videoId: string): Promise<UploadStatusResponse> {
  const response = await apiClient.get<UploadStatusResponse>(
    `/api/uploads/${encodeURIComponent(videoId)}/status`,
  );
  if (!response.ok) {
    throw new Error(response.error.message || 'Could not load the upload status');
  }
  return response.data;
}

/** Handlers for the live job status stream. */
export interface UploadEventsHandlers {
  /** Called for every replayed/live status event. */
  onStatus: (payload: UploadStatusResponse) => void;
  /** Called when the SSE transport errors (EventSource reconnects automatically). */
  onError?: (event: Event) => void;
}

/**
 * Opens the ticket-authenticated SSE stream for an upload job.
 *
 * The stream first replays the full `upload_job_events` history (catch-up),
 * then follows live transitions; the ticket is reusable within its TTL, so the
 * automatic `EventSource` reconnects keep working.
 */
export async function openUploadEvents(
  videoId: string,
  handlers: UploadEventsHandlers,
): Promise<SseConnection> {
  const base = `/api/uploads/${encodeURIComponent(videoId)}`;
  return openSseWithTicket(`${base}/event-ticket`, `${base}/events`, {
    onMessage: (event) => {
      try {
        handlers.onStatus(JSON.parse(event.data as string) as UploadStatusResponse);
      } catch (error) {
        logger.warn('upload: malformed status event', error);
      }
    },
    onError: handlers.onError,
  });
}

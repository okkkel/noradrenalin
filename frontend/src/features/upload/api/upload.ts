import type { CompleteUploadRequest, InitiateUploadResponse, Video } from '../../../core/types';
import { apiClient } from '../../../core/api-client';

/** Callbacks for tracking upload progress through different stages. */
export interface UploadCallbacks {
  /** Called when the upload session is being initiated. */
  onPreparing?: () => void;
  /** Called after each part is uploaded. */
  onPartUploaded?: (partIndex: number, totalParts: number) => void;
  /** Called with overall progress percentage (0-100). */
  onProgress?: (value: number) => void;
  /** Abort signal for cancellation */
  signal?: AbortSignal;
}

/**
 * Uploads a video file using multipart upload.
 *
 * Flow:
 * 1. Calls `onPreparing` callback.
 * 2. Initiates a multipart upload session with the backend.
 * 3. Uploads each part (directly to R2/S3 or via backend in local mode).
 * 4. Calls `onPartUploaded` and `onProgress` after each part.
 * 5. Completes the multipart upload and creates the video record.
 * 6. On any error, aborts the upload session and re-throws.
 *
 * @param file - The video file to upload.
 * @param metadata - Video metadata (title, description, hashtags, visibility, etc.).
 * @param callbacks - Optional callbacks for progress tracking.
 * @returns The created Video record.
 * @throws Error if upload fails at any stage.
 */
export async function uploadVideo(
  file: File,
  metadata: Omit<CompleteUploadRequest, 'session_id' | 'parts'>,
  callbacks: UploadCallbacks = {},
): Promise<Video> {
  const { signal } = callbacks;
  
  callbacks.onPreparing?.();

  // Check for abort before starting
  if (signal?.aborted) {
    const error = new Error('Upload aborted');
    error.name = 'AbortError';
    throw error;
  }

  const initiated = await apiClient.post<InitiateUploadResponse>('/api/videos/upload/initiate', {
    filename: file.name,
    content_type: file.type || 'application/octet-stream',
    file_size: file.size,
  });
  if (!initiated.ok) throw new Error(initiated.error.message || 'Could not start upload');

  const { data } = initiated;
  const completedParts: Array<{ part_number: number; etag: string }> = [];

  // Add abort listener
  const abortHandler = () => {
    const error = new Error('Upload aborted');
    error.name = 'AbortError';
    throw error;
  };

  if (signal) {
    signal.addEventListener('abort', abortHandler);
  }

  try {
    for (let index = 0; index < data.parts.length; index += 1) {
      // Check for abort before each part
      if (signal?.aborted) {
        const error = new Error('Upload aborted');
        error.name = 'AbortError';
        throw error;
      }

      const part = data.parts[index];
      const start = index * data.part_size;
      const body = file.slice(start, Math.min(start + data.part_size, file.size));
      let etag = '';
      if (data.local_mode) {
        const response = await apiClient.put<unknown>(
          `/api/videos/upload/local/${data.session_id}/${part.part_number}`,
          body,
        );
        if (!response.ok) throw new Error(`Upload part ${part.part_number} failed`);
        etag = '';
      } else {
        const response = await fetch(part.url, { method: 'PUT', body });
        if (!response.ok) throw new Error(`Upload part ${part.part_number} failed`);
        etag = response.headers.get('ETag') ?? response.headers.get('etag') ?? '';
      }
      completedParts.push({
        part_number: part.part_number,
        etag,
      });
      callbacks.onPartUploaded?.(index + 1, data.parts.length);
      callbacks.onProgress?.(Math.round(((index + 1) / data.parts.length) * 100));
    }

    const completed = await apiClient.post<Video>('/api/videos/upload/complete', {
      ...metadata,
      session_id: data.session_id,
      parts: completedParts,
    });
    if (!completed.ok) throw new Error(completed.error.message || 'Could not complete upload');
    return completed.data;
  } catch (error) {
    await apiClient.post('/api/videos/upload/abort', { session_id: data.session_id });
    throw error;
  } finally {
    if (signal) {
      signal.removeEventListener('abort', abortHandler);
    }
  }
}
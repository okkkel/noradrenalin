import { useState, useCallback, useRef } from 'react';
import { uploadVideo } from '../api/upload';

export type UploadStatus = 'idle' | 'preparing' | 'uploading' | 'processing' | 'published' | 'error';

export interface UploadProgress {
  stage: UploadStatus;
  progress: number; // 0-100
  uploadedPart: number;
  totalParts: number;
  message: string;
}

export interface UploadOptions {
  title: string;
  description?: string;
  hashtags: string[];
  visibility: 'public' | 'private' | 'unlisted';
  allowComments: boolean;
}

export interface UseUploadReturn {
  /** Current upload status */
  status: UploadStatus;
  /** Detailed progress info */
  progress: UploadProgress;
  /** Error message if any */
  error: string | null;
  /** Whether upload is in progress */
  isUploading: boolean;
  /** Start upload */
  startUpload: (file: File, options: UploadOptions) => Promise<void>;
  /** Cancel upload */
  cancelUpload: () => void;
  /** Reset upload state */
  reset: () => void;
  /** Retry failed upload */
  retry: (file: File, options: UploadOptions) => Promise<void>;
}

/**
 * Hook for managing video upload flow
 */
export function useUpload(): UseUploadReturn {
  const [status, setStatus] = useState<UploadStatus>('idle');
  const [progress, setProgress] = useState<UploadProgress>({
    stage: 'idle',
    progress: 0,
    uploadedPart: 0,
    totalParts: 0,
    message: '',
  });
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const isUploading = ['preparing', 'uploading', 'processing'].includes(status);

  const getStatusMessage = useCallback(
    (stage: UploadStatus, uploadedPart?: number, totalParts?: number): string => {
      switch (stage) {
        case 'preparing':
          return 'Preparing upload session…';
        case 'uploading':
          if (uploadedPart && totalParts) {
            return `Uploading part ${uploadedPart} of ${totalParts} · ${Math.round((uploadedPart / totalParts) * 100)}%`;
          }
          return 'Uploading…';
        case 'processing':
          return 'Upload complete. Video is being processed by the server. This may take a few minutes…';
        case 'published':
          return 'Your video has been published! ✓';
        case 'error':
          return 'Upload failed.';
        default:
          return '';
      }
    },
    []
  );

  const reset = useCallback(() => {
    setStatus('idle');
    setProgress({
      stage: 'idle',
      progress: 0,
      uploadedPart: 0,
      totalParts: 0,
      message: '',
    });
    setError(null);
    abortControllerRef.current = null;
  }, []);

  const startUpload = useCallback(
    async (file: File, options: UploadOptions) => {
      // Reset state
      setStatus('preparing');
      setError(null);
      setProgress({
        stage: 'preparing',
        progress: 0,
        uploadedPart: 0,
        totalParts: 0,
        message: getStatusMessage('preparing'),
      });

      abortControllerRef.current = new AbortController();

      try {
        await uploadVideo(file, options, {
          onPreparing: () => {
            setStatus('preparing');
            setProgress((prev) => ({
              ...prev,
              stage: 'preparing',
              message: getStatusMessage('preparing'),
            }));
          },
          onPartUploaded: (partIndex, total) => {
            setStatus('uploading');
            setProgress((prev) => ({
              ...prev,
              stage: 'uploading',
              uploadedPart: partIndex,
              totalParts: total,
              progress: Math.round((partIndex / total) * 100),
              message: getStatusMessage('uploading', partIndex, total),
            }));
          },
          onProgress: (value) => {
            setProgress((prev) => ({
              ...prev,
              progress: value,
            }));
          },
          signal: abortControllerRef.current.signal,
        });

        setStatus('processing');
        setProgress((prev) => ({
          ...prev,
          stage: 'processing',
          progress: 100,
          message: getStatusMessage('processing'),
        }));

        // Give user a moment to see processing message
        await new Promise((resolve) => setTimeout(resolve, 1500));

        setStatus('published');
        setProgress((prev) => ({
          ...prev,
          stage: 'published',
          message: getStatusMessage('published'),
        }));
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          // Upload was cancelled
          reset();
          return;
        }
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Upload failed.');
        setProgress((prev) => ({
          ...prev,
          stage: 'error',
          message: getStatusMessage('error'),
        }));
      }
    },
    [getStatusMessage, reset]
  );

  const cancelUpload = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    reset();
  }, [reset]);

  const retry = useCallback(
    async (file: File, options: UploadOptions) => {
      reset();
      await startUpload(file, options);
    },
    [reset, startUpload]
  );

  return {
    status,
    progress,
    error,
    isUploading,
    startUpload,
    cancelUpload,
    reset,
    retry,
  };
}
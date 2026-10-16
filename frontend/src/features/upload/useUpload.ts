/**
 * Upload hook: transport progress plus the real server-side job status.
 *
 * Replaces the wave-0 fake timer: after `complete` the hook requests an SSE
 * ticket and follows `GET /api/uploads/{id}/events` (catch-up replay + live
 * transitions). Terminal states (`ready|rejected|failed`) carry the server
 * error message and stop the stream; `Retry` re-runs the last upload.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { SseConnection } from '../../core/net/sse';
import type { I18nContextValue } from '../../core/i18n';
import { useTranslation } from '../../core/i18n';
import { logger } from '../../core/logger';
import { fetchUploadStatus, openUploadEvents, uploadVideo } from './api';
import type { UploadJobStatus, UploadMetadata, UploadPhase, UploadStatusResponse } from './types';
import { isTerminalStatus } from './uploadStatus';

/** State and actions returned by {@link useUpload}. */
export interface UseUploadResult {
  /** Current phase of the upload/processing flow. */
  phase: UploadPhase;
  /** Transport progress in percent (0-100). */
  progress: number;
  /** Number of uploaded parts. */
  uploadedPart: number;
  /** Total number of parts of the upload session. */
  totalParts: number;
  /** Latest server-side job status (`null` before the job exists). */
  jobStatus: UploadJobStatus | null;
  /** Server-provided reject/fail reason or transport error. */
  errorMessage: string | null;
  /** Video id returned by `complete` (job id alias `{id}` for status/SSE). */
  videoId: string | null;
  /** True while preparing/uploading or while the pipeline is running. */
  isBusy: boolean;
  /** Starts a new upload (aborts and replaces any running one). */
  startUpload: (file: File, metadata: UploadMetadata) => Promise<void>;
  /** Repeats the last upload after a rejection/failure/transport error. */
  retry: () => Promise<void>;
  /** Cancels an in-flight upload and resets the state. */
  cancel: () => void;
  /** Resets to idle without cancelling (used after terminal states). */
  reset: () => void;
}

function errorMessageOf(error: unknown, t: I18nContextValue['t']): string {
  if (error instanceof Error && error.message) return error.message;
  return t('upload.status.error');
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function useUpload(): UseUploadResult {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<UploadPhase>('idle');
  const [progress, setProgress] = useState(0);
  const [uploadedPart, setUploadedPart] = useState(0);
  const [totalParts, setTotalParts] = useState(0);
  const [jobStatus, setJobStatus] = useState<UploadJobStatus | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [videoId, setVideoId] = useState<string | null>(null);

  const sseRef = useRef<SseConnection | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const lastRequestRef = useRef<{ file: File; metadata: UploadMetadata } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sseRef.current?.close();
      sseRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const closeFeed = useCallback(() => {
    sseRef.current?.close();
    sseRef.current = null;
  }, []);

  const applyStatus = useCallback(
    (payload: UploadStatusResponse) => {
      if (!mountedRef.current) return;
      setJobStatus(payload.status);
      setPhase(payload.status);
      if (payload.errorMessage) {
        setErrorMessage(payload.errorMessage);
      }
      if (isTerminalStatus(payload.status)) {
        closeFeed();
      }
    },
    [closeFeed],
  );

  /** Reconciles the state via REST when the SSE transport errors. */
  const reconcile = useCallback(
    async (id: string) => {
      try {
        applyStatus(await fetchUploadStatus(id));
      } catch (error) {
        logger.warn('upload: status reconciliation failed', error);
      }
    },
    [applyStatus],
  );

  const subscribeToStatus = useCallback(
    async (id: string) => {
      const connection = await openUploadEvents(id, {
        onStatus: applyStatus,
        onError: () => {
          // EventSource reconnects automatically; reconcile in the meantime.
          void reconcile(id);
        },
      });
      if (!mountedRef.current) {
        connection.close();
        return;
      }
      closeFeed();
      sseRef.current = connection;
    },
    [applyStatus, closeFeed, reconcile],
  );

  const startUpload = useCallback(
    async (file: File, metadata: UploadMetadata) => {
      lastRequestRef.current = { file, metadata };
      closeFeed();
      abortRef.current?.abort();

      setPhase('preparing');
      setProgress(0);
      setUploadedPart(0);
      setTotalParts(0);
      setJobStatus(null);
      setErrorMessage(null);
      setVideoId(null);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const video = await uploadVideo(file, metadata, {
          onPreparing: () => mountedRef.current && setPhase('preparing'),
          onPartUploaded: (part, total) => {
            if (!mountedRef.current) return;
            setPhase('uploading');
            setUploadedPart(part);
            setTotalParts(total);
            setProgress(Math.round((part / total) * 100));
          },
          onProgress: (value) => mountedRef.current && setProgress(value),
          signal: controller.signal,
        });

        if (!mountedRef.current) return;
        logger.upload('upload complete, following job status', { videoId: video.id });
        setVideoId(video.id);
        setJobStatus('queued');
        setPhase('queued');
        await subscribeToStatus(video.id);
      } catch (error) {
        if (isAbortError(error)) return;
        if (!mountedRef.current) return;
        logger.warn('upload failed', error);
        setPhase('error');
        setErrorMessage(errorMessageOf(error, t));
      }
    },
    [closeFeed, subscribeToStatus, t],
  );

  const retry = useCallback(async () => {
    const last = lastRequestRef.current;
    if (!last) return;
    await startUpload(last.file, last.metadata);
  }, [startUpload]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    closeFeed();
    if (!mountedRef.current) return;
    setPhase('idle');
    setProgress(0);
    setUploadedPart(0);
    setTotalParts(0);
    setJobStatus(null);
    setErrorMessage(null);
    setVideoId(null);
  }, [closeFeed]);

  const reset = useCallback(() => {
    closeFeed();
    setPhase('idle');
    setProgress(0);
    setUploadedPart(0);
    setTotalParts(0);
    setJobStatus(null);
    setErrorMessage(null);
    setVideoId(null);
  }, [closeFeed]);

  const isBusy =
    phase === 'preparing' ||
    phase === 'uploading' ||
    phase === 'queued' ||
    phase === 'processing';

  return {
    phase,
    progress,
    uploadedPart,
    totalParts,
    jobStatus,
    errorMessage,
    videoId,
    isBusy,
    startUpload,
    retry,
    cancel,
    reset,
  };
}

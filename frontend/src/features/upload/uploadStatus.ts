/**
 * Pure status helpers of the upload feature (unit-tested, no React/DOM).
 */

import type { UploadJobStatus, UploadPhase } from './types';

/** Terminal job statuses stop the SSE stream. */
export function isTerminalStatus(status: UploadJobStatus): boolean {
  return status === 'ready' || status === 'rejected' || status === 'failed';
}

/** Job is accepted and the pipeline is (still) running. */
export function isActiveStatus(status: UploadJobStatus): boolean {
  return status === 'queued' || status === 'processing';
}

/**
 * Normalizes an arbitrary phase into a terminal one, if applicable.
 * (Used to decide whether the SSE stream can be closed.)
 */
export function isTerminalPhase(phase: UploadPhase): boolean {
  return phase === 'ready' || phase === 'rejected' || phase === 'failed' || phase === 'error';
}

/** Human readable status message for the status panel. */
export function phaseMessage(phase: UploadPhase, errorMessage: string | null): string {
  switch (phase) {
    case 'preparing':
      return 'Preparing upload session…';
    case 'uploading':
      return 'Uploading…';
    case 'queued':
      return 'Upload complete. Your video is queued for processing…';
    case 'processing':
      return 'Your video is being processed (transcoding and moderation)…';
    case 'ready':
      return 'Your video has been published! ✓';
    case 'rejected':
      return `The video was rejected: ${errorMessage ?? 'unknown reason'}`;
    case 'failed':
      return `Processing failed: ${errorMessage ?? 'unknown error'}`;
    case 'error':
      return errorMessage ?? 'Upload failed.';
    default:
      return '';
  }
}

/** Visual tone of the status panel. */
export function phaseTone(phase: UploadPhase): 'info' | 'success' | 'error' {
  if (phase === 'ready') return 'success';
  if (phase === 'rejected' || phase === 'failed' || phase === 'error') return 'error';
  return 'info';
}

/** Whether the status panel should show a spinner. */
export function phaseShowsSpinner(phase: UploadPhase): boolean {
  return (
    phase === 'preparing' ||
    phase === 'uploading' ||
    phase === 'queued' ||
    phase === 'processing'
  );
}

/** Whether the form may be submitted again. */
export function isSubmitDisabled(phase: UploadPhase): boolean {
  return !(phase === 'idle' || phase === 'rejected' || phase === 'failed' || phase === 'error');
}

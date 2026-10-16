/**
 * Pure status helpers of the upload feature (unit-tested, no React/DOM).
 */

import type { I18nContextValue } from '../../core/i18n';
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

/** Human readable status message for the status panel (translated via `t`). */
export function phaseMessage(
  phase: UploadPhase,
  errorMessage: string | null,
  t: I18nContextValue['t'],
): string {
  switch (phase) {
    case 'preparing':
      return t('upload.status.preparing');
    case 'uploading':
      return t('upload.status.uploading');
    case 'queued':
      return t('upload.status.queued');
    case 'processing':
      return t('upload.status.processing');
    case 'ready':
      return t('upload.status.ready');
    case 'rejected':
      return t('upload.status.rejected', {
        reason: errorMessage ?? t('upload.status.unknown_reason'),
      });
    case 'failed':
      return t('upload.status.failed', {
        reason: errorMessage ?? t('upload.status.unknown_error'),
      });
    case 'error':
      return errorMessage ?? t('upload.status.error');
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

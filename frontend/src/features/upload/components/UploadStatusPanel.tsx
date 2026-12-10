/**
 * Status panel of the upload flow: progress bar, real job status with
 * server-provided reject/fail reasons and a retry action.
 *
 * Transport/API failures render as a bordered alert card with a title and a
 * localized explanation (quota exhausted, rate limit, expired session, …)
 * instead of raw API text.
 */

import { Button, Icon } from '../../../core/ui';
import { useTranslation } from '../../../core/i18n';
import type { UploadPhase } from '../types';
import { phaseMessage, phaseShowsSpinner, phaseTone } from '../uploadStatus';

export interface UploadStatusPanelProps {
  phase: UploadPhase;
  progress: number;
  uploadedPart: number;
  totalParts: number;
  errorMessage: string | null;
  /** Retry is offered for rejected/failed/transport-error states. */
  canRetry: boolean;
  onRetry: () => void;
}

const toneClasses: Record<'info' | 'success', string> = {
  info: 'bg-surface-high text-text-primary',
  success: 'bg-primary/10 text-primary',
};

export function UploadStatusPanel({
  phase,
  progress,
  uploadedPart,
  totalParts,
  errorMessage,
  canRetry,
  onRetry,
}: UploadStatusPanelProps) {
  const { t } = useTranslation();
  if (phase === 'idle') return null;

  const tone = phaseTone(phase);

  if (tone === 'error') {
    const titleKey =
      phase === 'rejected'
        ? 'upload.error.rejected_title'
        : phase === 'failed'
          ? 'upload.error.failed_title'
          : 'upload.error.title';

    return (
      <div className="space-y-3" role="alert">
        <div className="flex items-start gap-3 rounded-xl border border-error/30 bg-error/10 p-4">
          <Icon className="mt-0.5 shrink-0 text-error" name="error" size={20} />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-body-sm font-semibold text-text-primary">{t(titleKey)}</p>
            <p className="break-words text-body-sm text-text-secondary">
              {phaseMessage(phase, errorMessage, t)}
            </p>
          </div>
        </div>

        {canRetry && (
          <Button className="w-full" onClick={onRetry} type="button" variant="secondary">
            <Icon name="refresh" size={18} />
            {t('upload.retry')}
          </Button>
        )}
      </div>
    );
  }

  const spinner = phaseShowsSpinner(phase);

  return (
    <div className="space-y-3" role="status" aria-live="polite">
      <div className={`flex items-center gap-3 rounded-xl p-3 ${toneClasses[tone]}`}>
        {spinner && <Icon className="animate-spin" name="progress_activity" size={20} />}
        {tone === 'success' && <Icon name="check_circle" size={20} />}
        <span className="text-body-sm">{phaseMessage(phase, errorMessage, t)}</span>
      </div>

      {(phase === 'preparing' || phase === 'uploading') && (
        <div>
          <progress
            aria-label={t('upload.a11y.progress')}
            className="h-1.5 w-full appearance-none rounded-full bg-surface-high"
            max="100"
            value={phase === 'preparing' ? 0 : progress}
          />
          {phase === 'uploading' && totalParts > 0 && (
            <p className="mt-1 text-caption-sm text-text-secondary">
              {t('upload.status.parts', {
                part: uploadedPart,
                total: totalParts,
                progress,
              })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

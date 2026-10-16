/**
 * Status panel of the upload flow: progress bar, real job status with
 * server-provided reject/fail reasons and a retry action.
 */

import { Button } from '../../../core/ui';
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

const toneClasses: Record<'info' | 'success' | 'error', string> = {
  info: 'bg-surface-high text-text-primary',
  success: 'bg-primary/10 text-primary',
  error: 'bg-error/10 text-error',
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
  const spinner = phaseShowsSpinner(phase);

  return (
    <div className="mb-4 space-y-3" role="status" aria-live="polite">
      <div className={`flex items-center gap-3 rounded-xl p-3 ${toneClasses[tone]}`}>
        {spinner && (
          <span className="material-symbols-outlined animate-spin" aria-hidden="true">
            progress_activity
          </span>
        )}
        {tone === 'success' && (
          <span className="material-symbols-outlined" aria-hidden="true">
            done
          </span>
        )}
        {tone === 'error' && (
          <span className="material-symbols-outlined" aria-hidden="true">
            error
          </span>
        )}
        <span className="text-body-sm">{phaseMessage(phase, errorMessage, t)}</span>
      </div>

      {(phase === 'preparing' || phase === 'uploading') && (
        <div>
          <progress
            className="h-1.5 w-full appearance-none rounded-full bg-surface-high"
            value={phase === 'preparing' ? 0 : progress}
            max="100"
            aria-label={t('upload.a11y.progress')}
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

      {canRetry && (
        <Button type="button" variant="secondary" onClick={onRetry} className="w-full">
          <span className="material-symbols-outlined">refresh</span>
          {t('upload.retry')}
        </Button>
      )}
    </div>
  );
}

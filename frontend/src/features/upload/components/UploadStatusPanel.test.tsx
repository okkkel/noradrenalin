// @vitest-environment jsdom
/**
 * The status panel renders transport failures as a bordered alert card with a
 * localized title and message instead of raw API text.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { I18nProvider } from '../../../core/i18n';
import { UploadStatusPanel } from './UploadStatusPanel';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function renderPanel(phase: 'error' | 'rejected', errorMessage: string) {
  return render(
    <I18nProvider>
      <UploadStatusPanel
        canRetry
        errorMessage={errorMessage}
        onRetry={vi.fn()}
        phase={phase}
        progress={0}
        totalParts={0}
        uploadedPart={0}
      />
    </I18nProvider>,
  );
}

describe('UploadStatusPanel', () => {
  it('renders quota failures as a formatted alert without raw API text', () => {
    renderPanel('error', 'The video storage is full right now. Please try again later.');

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Upload failed');
    expect(alert.textContent).toContain('The video storage is full right now.');
    expect(alert.textContent).not.toContain('storage quota');
    expect(screen.getByRole('button', { name: /Try again/i })).toBeTruthy();
  });

  it('labels rejected videos with their server reason', () => {
    renderPanel('rejected', 'nudity detected');

    expect(screen.getByRole('alert').textContent).toContain('Video rejected');
    expect(screen.getByRole('alert').textContent).toContain('nudity detected');
  });
});

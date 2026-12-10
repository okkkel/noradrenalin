/**
 * Unit tests for the pure upload status helpers.
 */

import { describe, expect, it } from 'vitest';

import { interpolate, resolveTranslation } from '../../core/i18n';
import {
  isActiveStatus,
  isSubmitDisabled,
  isTerminalPhase,
  isTerminalStatus,
  phaseMessage,
  phaseShowsSpinner,
  phaseTone,
} from './uploadStatus';

/**
 * Minimal `t` bound to the English catalog — mirrors the default i18n context
 * used in production tests without a provider.
 */
function t(key: string, params?: Record<string, string | number>): string {
  const template = resolveTranslation(key, 'en', null);
  if (template === undefined) return key;
  return interpolate(template, params);
}

describe('status classification', () => {
  it('treats ready/rejected/failed as terminal job statuses', () => {
    expect(isTerminalStatus('ready')).toBe(true);
    expect(isTerminalStatus('rejected')).toBe(true);
    expect(isTerminalStatus('failed')).toBe(true);
    expect(isTerminalStatus('queued')).toBe(false);
    expect(isTerminalStatus('processing')).toBe(false);
  });

  it('treats queued/processing as active pipeline statuses', () => {
    expect(isActiveStatus('queued')).toBe(true);
    expect(isActiveStatus('processing')).toBe(true);
    expect(isActiveStatus('ready')).toBe(false);
  });

  it('normalizes phases to terminal ones including transport errors', () => {
    expect(isTerminalPhase('ready')).toBe(true);
    expect(isTerminalPhase('rejected')).toBe(true);
    expect(isTerminalPhase('failed')).toBe(true);
    expect(isTerminalPhase('error')).toBe(true);
    expect(isTerminalPhase('uploading')).toBe(false);
    expect(isTerminalPhase('idle')).toBe(false);
  });
});

describe('phaseMessage', () => {
  it('describes in-flight phases', () => {
    expect(phaseMessage('preparing', null, t)).toContain('Preparing');
    expect(phaseMessage('uploading', null, t)).toContain('Uploading');
    expect(phaseMessage('queued', null, t)).toContain('queued');
    expect(phaseMessage('processing', null, t)).toContain('processed');
  });

  it('uses a friendly moderation message and preserves technical failure reasons', () => {
    const rejection = phaseMessage('rejected', 'NSFW content detected (score: 0.99)', t);
    expect(rejection).toContain('explicit sexual');
    expect(rejection).not.toContain('0.99');
    expect(phaseMessage('failed', 'transcode crashed', t)).toBe(
      'Processing failed: transcode crashed',
    );
    expect(phaseMessage('failed', null, t)).toContain('unknown error');
  });

  it('falls back for transport errors and stays empty when idle', () => {
    expect(phaseMessage('error', 'network down', t)).toBe('network down');
    expect(phaseMessage('error', null, t)).toBe('Upload failed.');
    expect(phaseMessage('idle', null, t)).toBe('');
  });
});

describe('panel presentation helpers', () => {
  it('maps tones per phase', () => {
    expect(phaseTone('ready')).toBe('success');
    expect(phaseTone('rejected')).toBe('error');
    expect(phaseTone('failed')).toBe('error');
    expect(phaseTone('error')).toBe('error');
    expect(phaseTone('queued')).toBe('info');
    expect(phaseTone('uploading')).toBe('info');
  });

  it('shows a spinner only while work is in flight', () => {
    expect(phaseShowsSpinner('preparing')).toBe(true);
    expect(phaseShowsSpinner('uploading')).toBe(true);
    expect(phaseShowsSpinner('queued')).toBe(true);
    expect(phaseShowsSpinner('processing')).toBe(true);
    expect(phaseShowsSpinner('ready')).toBe(false);
    expect(phaseShowsSpinner('rejected')).toBe(false);
    expect(phaseShowsSpinner('idle')).toBe(false);
  });

  it('allows resubmitting after idle/rejected/failed/error', () => {
    expect(isSubmitDisabled('idle')).toBe(false);
    expect(isSubmitDisabled('rejected')).toBe(false);
    expect(isSubmitDisabled('failed')).toBe(false);
    expect(isSubmitDisabled('error')).toBe(false);
    expect(isSubmitDisabled('preparing')).toBe(true);
    expect(isSubmitDisabled('uploading')).toBe(true);
    expect(isSubmitDisabled('queued')).toBe(true);
    expect(isSubmitDisabled('processing')).toBe(true);
    expect(isSubmitDisabled('ready')).toBe(true);
  });
});

/**
 * Unit tests for upload error mapping (no React, no network).
 */

import { describe, expect, it } from 'vitest';

import { interpolate, resolveTranslation } from '../../core/i18n';
import { UploadApiError } from './api';
import { uploadErrorMessage } from './uploadErrors';

/** Minimal `t` bound to the English catalog. */
function t(key: string, params?: Record<string, string | number>): string {
  const template = resolveTranslation(key, 'en', null);
  if (template === undefined) return key;
  return interpolate(template, params);
}

describe('uploadErrorMessage', () => {
  it('maps quota exhaustion to a friendly message', () => {
    const message = uploadErrorMessage(
      new UploadApiError('storage quota of 7000 MB is exhausted', 'insufficient_storage'),
      t,
    );
    expect(message).toBe('The video storage is full right now. Please try again later.');
    expect(message).not.toContain('storage quota');
  });

  it('maps rate limits to a retry hint', () => {
    expect(
      uploadErrorMessage(
        new UploadApiError('daily upload limit of 100 reached', 'too_many_requests'),
        t,
      ),
    ).toContain('upload limit');
  });

  it('maps dropped parts and expired sessions', () => {
    expect(uploadErrorMessage(new UploadApiError('part 3 failed', 'part_failed'), t)).toContain(
      'connection dropped',
    );
    expect(
      uploadErrorMessage(new UploadApiError('Upload session not found', 'session_invalid'), t),
    ).toContain('expired');
  });

  it('keeps unknown server messages', () => {
    expect(uploadErrorMessage(new UploadApiError('Custom server hint', 'weird_code'), t)).toBe(
      'Custom server hint',
    );
  });

  it('maps transport failures to the network hint', () => {
    expect(uploadErrorMessage(new TypeError('Failed to fetch'), t)).toContain(
      'Could not reach the server',
    );
  });

  it('falls back to the generic message for unknown values', () => {
    expect(uploadErrorMessage({ nope: true }, t)).toContain('Something went wrong');
  });
});

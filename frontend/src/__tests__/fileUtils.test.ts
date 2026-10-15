/**
 * Unit tests for the pure file helpers of the upload feature.
 */

import { describe, expect, it } from 'vitest';

import {
  ALLOWED_VIDEO_TYPES,
  MAX_UPLOAD_BYTES,
  defaultTitleFromFilename,
  normalizeHashtags,
  validateVideoFile,
} from '../features/upload/fileUtils';

/** The validation only reads `type` and `size`, so a struct-like fake is enough. */
function fakeFile(type: string, size: number): File {
  return { type, size } as unknown as File;
}

describe('validateVideoFile', () => {
  it('accepts every allowed MIME type below the size limit', () => {
    for (const type of ALLOWED_VIDEO_TYPES) {
      expect(validateVideoFile(fakeFile(type, 1024)).valid).toBe(true);
    }
  });

  it('accepts exactly the maximum size', () => {
    expect(validateVideoFile(fakeFile('video/mp4', MAX_UPLOAD_BYTES)).valid).toBe(true);
  });

  it('rejects unsupported types', () => {
    const result = validateVideoFile(fakeFile('video/avi', 1024));
    expect(result.valid).toBe(false);
    expect(result.error).toContain('Unsupported file type');
  });

  it('rejects files above the size limit', () => {
    const result = validateVideoFile(fakeFile('video/mp4', MAX_UPLOAD_BYTES + 1));
    expect(result.valid).toBe(false);
    expect(result.error).toContain('3GB');
  });
});

describe('defaultTitleFromFilename', () => {
  it('strips the extension only', () => {
    expect(defaultTitleFromFilename('clip.final.mov')).toBe('clip.final');
    expect(defaultTitleFromFilename('noext')).toBe('noext');
    expect(defaultTitleFromFilename('with spaces.webm')).toBe('with spaces');
  });
});

describe('normalizeHashtags', () => {
  it('lowercases, strips leading #, de-duplicates and drops empties', () => {
    expect(normalizeHashtags(['#Cats', ' cats ', '#DOGS', '', '#', '#dogs'])).toEqual([
      '#cats',
      '#dogs',
    ]);
  });

  it('keeps insertion order of first occurrences', () => {
    expect(normalizeHashtags(['b', 'a', '#B'])).toEqual(['#b', '#a']);
  });

  it('returns an empty array for empty input', () => {
    expect(normalizeHashtags([])).toEqual([]);
  });
});

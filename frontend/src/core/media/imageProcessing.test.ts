// @vitest-environment jsdom
/**
 * Tests of the canvas-free parts of the shared image preparation: source
 * validation, output-size math and the jsdom guard of the encoder (jsdom has
 * no canvas backend → typed `canvas_unsupported` instead of a crash).
 *
 * The module was extracted from `features/profile/utils/imageProcessing.ts`
 * so profile and comment uploads share one pipeline; the use-case presets are
 * covered next to their features.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  centeredSquareCrop,
  computeTargetSize,
  encodeCroppedImage,
  ImageProcessingError,
  MAX_SOURCE_BYTES,
  validateSourceImage,
  type EncodePreset,
} from './imageProcessing';

/** Local stand-in preset (mirrors the profile avatar constraints). */
const SQUARE_PRESET: EncodePreset = { maxWidth: 512, maxHeight: 512, quality: 0.85 };
/** Local stand-in preset (mirrors the profile banner constraints). */
const WIDE_PRESET: EncodePreset = { maxWidth: 1920, maxHeight: 640, quality: 0.85 };

/** Tiny file with a faked byte size (allocating 8 MB in a test is wasteful). */
function makeFile(type: string, size: number): File {
  const file = new File(['x'], 'photo', { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('validateSourceImage', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp', 'image/jpeg; charset=binary'])(
    'accepts %s',
    (type) => {
      expect(() => validateSourceImage(makeFile(type, 1024))).not.toThrow();
    },
  );

  it('rejects unsupported types with a typed error', () => {
    try {
      validateSourceImage(makeFile('image/gif', 1024));
      expect.unreachable('gif must be rejected');
    } catch (error) {
      expect(error).toBeInstanceOf(ImageProcessingError);
      expect((error as ImageProcessingError).code).toBe('unsupported_type');
    }
  });

  it('rejects empty and oversized files', () => {
    for (const size of [0, MAX_SOURCE_BYTES + 1]) {
      expect(() => validateSourceImage(makeFile('image/png', size))).toThrowError(ImageProcessingError);
    }
  });

  it('accepts a file exactly at the limit', () => {
    expect(() => validateSourceImage(makeFile('image/webp', MAX_SOURCE_BYTES))).not.toThrow();
  });
});

describe('centeredSquareCrop', () => {
  it('takes the largest centered square of a landscape image', () => {
    expect(centeredSquareCrop({ width: 4000, height: 3000 })).toEqual({
      x: 500,
      y: 0,
      width: 3000,
      height: 3000,
    });
  });

  it('takes the largest centered square of a portrait image', () => {
    expect(centeredSquareCrop({ width: 1080, height: 1920 })).toEqual({
      x: 0,
      y: 420,
      width: 1080,
      height: 1080,
    });
  });

  it('keeps square images unchanged', () => {
    expect(centeredSquareCrop({ width: 512, height: 512 })).toEqual({
      x: 0,
      y: 0,
      width: 512,
      height: 512,
    });
  });
});

describe('computeTargetSize', () => {
  it('caps a large avatar crop at 512×512', () => {
    expect(computeTargetSize({ width: 3000, height: 3000 }, SQUARE_PRESET)).toEqual({
      width: 512,
      height: 512,
    });
  });

  it('does not upscale a small crop', () => {
    expect(computeTargetSize({ width: 200, height: 200 }, SQUARE_PRESET)).toEqual({
      width: 200,
      height: 200,
    });
  });

  it('caps a 3:1 banner crop at 1920×640', () => {
    expect(computeTargetSize({ width: 3000, height: 1000 }, WIDE_PRESET)).toEqual({
      width: 1920,
      height: 640,
    });
  });

  it('caps the long edge of a comment image at 1600 without distortion', () => {
    const commentPreset: EncodePreset = { maxWidth: 1600, maxHeight: 1600, quality: 0.85 };
    expect(computeTargetSize({ width: 4000, height: 3000 }, commentPreset)).toEqual({
      width: 1600,
      height: 1200,
    });
    expect(computeTargetSize({ width: 3000, height: 4000 }, commentPreset)).toEqual({
      width: 1200,
      height: 1600,
    });
  });

  it('keeps the aspect ratio and stays at least 1px', () => {
    expect(computeTargetSize({ width: 900, height: 300 }, WIDE_PRESET)).toEqual({
      width: 900,
      height: 300,
    });
    expect(computeTargetSize({ width: 0.4, height: 0.2 }, WIDE_PRESET)).toEqual({
      width: 1,
      height: 1,
    });
  });
});

describe('encodeCroppedImage', () => {
  it('fails typed (not crashing) when the environment has no canvas encoder', async () => {
    // jsdom's canvas has no 2D backend; stub the context to null.
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null);
    const fakeImage = { width: 100, height: 100 } as unknown as HTMLImageElement;
    await expect(
      encodeCroppedImage(fakeImage, { x: 0, y: 0, width: 100, height: 100 }, SQUARE_PRESET),
    ).rejects.toMatchObject({ code: 'canvas_unsupported' });
    getContext.mockRestore();
  });
});

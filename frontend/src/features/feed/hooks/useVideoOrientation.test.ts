// @vitest-environment jsdom
/**
 * Feed orientation detection: the thumbnail probe classifies portrait vs.
 * landscape without touching the stream; the media-element metadata is the
 * fallback for items without a usable thumbnail. Default is always portrait
 * (the established 9:16 docking layout).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { orientationFromSize, useVideoOrientation } from './useVideoOrientation';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** jsdom never loads images; this stub reports fixed natural dimensions. */
function stubImageSize(width: number, height: number): { loads: () => number } {
  let loads = 0;
  class MockImage {
    naturalWidth = width;
    naturalHeight = height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      loads += 1;
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal('Image', MockImage);
  return { loads: () => loads };
}

describe('orientationFromSize', () => {
  it('classifies portrait frames and treats square/wider frames as landscape', () => {
    expect(orientationFromSize(1080, 1920)).toBe('portrait');
    expect(orientationFromSize(1920, 1080)).toBe('landscape');
    expect(orientationFromSize(1280, 720)).toBe('landscape');
    expect(orientationFromSize(1000, 1000)).toBe('landscape');
  });

  it('returns null for unusable measurements', () => {
    expect(orientationFromSize(0, 0)).toBeNull();
    expect(orientationFromSize(-1, 100)).toBeNull();
    expect(orientationFromSize(Number.NaN, 100)).toBeNull();
  });
});

describe('useVideoOrientation', () => {
  it('starts portrait and switches to landscape once a landscape thumbnail measured', async () => {
    stubImageSize(1920, 1080);
    const { result } = renderHook(() =>
      useVideoOrientation({ thumbnailUrl: 'http://localhost/land.jpg' }),
    );

    expect(result.current.orientation).toBe('portrait');

    await waitFor(() => expect(result.current.orientation).toBe('landscape'));
  });

  it('keeps portrait for a portrait thumbnail (after the probe ran)', async () => {
    const probe = stubImageSize(1080, 1920);
    const { result } = renderHook(() =>
      useVideoOrientation({ thumbnailUrl: 'http://localhost/portrait.jpg' }),
    );

    await waitFor(() => expect(probe.loads()).toBe(1));
    expect(result.current.orientation).toBe('portrait');
  });

  it('exposes the measured frame aspect ratio for rail anchoring', async () => {
    stubImageSize(1920, 1080);
    const { result } = renderHook(() =>
      useVideoOrientation({ thumbnailUrl: 'http://localhost/land.jpg' }),
    );

    // No measurement yet → no ratio (callers must fall back).
    expect(result.current.frameAspectRatio).toBeNull();

    await waitFor(() => expect(result.current.frameAspectRatio).toBeCloseTo(16 / 9));
  });

  it('reports the aspect ratio from the media metadata fallback too', () => {
    const { result } = renderHook(() => useVideoOrientation({ thumbnailUrl: null }));

    act(() => result.current.reportSize(1080, 1920));
    expect(result.current.frameAspectRatio).toBeCloseTo(9 / 16);

    // Unusable measurements leave the previous ratio untouched.
    act(() => result.current.reportSize(0, 0));
    expect(result.current.frameAspectRatio).toBeCloseTo(9 / 16);
  });

  it('corrects items without a thumbnail from the media metadata', () => {
    const { result } = renderHook(() => useVideoOrientation({ thumbnailUrl: null }));

    expect(result.current.orientation).toBe('portrait');

    act(() => result.current.reportSize(1280, 720));
    expect(result.current.orientation).toBe('landscape');

    // Unusable measurements are ignored.
    act(() => result.current.reportSize(0, 0));
    expect(result.current.orientation).toBe('landscape');
  });
});

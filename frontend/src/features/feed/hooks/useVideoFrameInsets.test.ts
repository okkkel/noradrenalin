// @vitest-environment jsdom
/**
 * Wide-stage rail anchoring: the rail must sit on the actual video frame's
 * edge, so the letterbox bars of a `contain`-fitted frame are measured. The
 * pure helper covers the geometry; the hook covers the box measurement.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { letterboxInsets, useVideoFrameInsets } from './useVideoFrameInsets';

// Vitest globals are disabled, so @testing-library's auto-cleanup is not
// registered; unmount between tests explicitly.
afterEach(cleanup);

/** jsdom rects are all zero — give the measured box a real geometry. */
function mockBoxRect(element: HTMLElement, width: number, height: number): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('letterboxInsets', () => {
  it('returns zero insets when the frame fills the box', () => {
    expect(letterboxInsets(1600, 900, 16 / 9)).toEqual({ x: 0, y: 0 });
    expect(letterboxInsets(800, 450, 16 / 9)).toEqual({ x: 0, y: 0 });
  });

  it('splits a width-bound frame\'s horizontal bars evenly', () => {
    const insets = letterboxInsets(1600, 800, 16 / 9);

    expect(insets.y).toBe(0);
    expect(insets.x).toBeCloseTo((1600 - (800 * 16) / 9) / 2, 5);
  });

  it('reports vertical bars for a height-bound frame', () => {
    const insets = letterboxInsets(800, 1200, 16 / 9);

    expect(insets.x).toBe(0);
    expect(insets.y).toBeCloseTo((1200 - (800 * 9) / 16) / 2, 5);
  });

  it('falls back to zero for unusable inputs', () => {
    expect(letterboxInsets(0, 0, 16 / 9)).toEqual({ x: 0, y: 0 });
    expect(letterboxInsets(1600, 800, 0)).toEqual({ x: 0, y: 0 });
    expect(letterboxInsets(Number.NaN, 800, 16 / 9)).toEqual({ x: 0, y: 0 });
  });
});

describe('useVideoFrameInsets', () => {
  it('measures the referenced box against the frame ratio', async () => {
    const box = document.createElement('div');
    document.body.appendChild(box);
    mockBoxRect(box, 1600, 800);

    const { result } = renderHook(() =>
      useVideoFrameInsets({ enabled: true, frameAspectRatio: 16 / 9, boxRef: { current: box } }),
    );

    // The first measurement is deferred (setState-in-effect pattern).
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.x).toBeCloseTo((1600 - (800 * 16) / 9) / 2, 5);
    expect(result.current?.y).toBe(0);

    box.remove();
  });

  it('stays null while disabled or without a measured ratio', async () => {
    const box = document.createElement('div');
    const disabled = renderHook(() =>
      useVideoFrameInsets({ enabled: false, frameAspectRatio: 16 / 9, boxRef: { current: box } }),
    );
    expect(disabled.result.current).toBeNull();

    const unmeasured = renderHook(() =>
      useVideoFrameInsets({ enabled: true, frameAspectRatio: null, boxRef: { current: box } }),
    );
    expect(unmeasured.result.current).toBeNull();
  });
});

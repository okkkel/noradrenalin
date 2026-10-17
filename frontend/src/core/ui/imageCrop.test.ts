/**
 * Unit tests of the pure crop math (no DOM): cover scale, pan clamping,
 * zoom behaviour and source-pixel mapping for square (avatar) and wide
 * (banner) frames.
 */
import { describe, expect, it } from 'vitest';

import {
  clampTransform,
  computeCropRect,
  coverScale,
  DEFAULT_TRANSFORM,
  MAX_ZOOM,
  maxOffsets,
} from './imageCrop';

const squareViewport = { width: 360, height: 360 };
const wideViewport = { width: 600, height: 200 };

describe('coverScale', () => {
  it('covers the frame on the smaller axis (landscape into square)', () => {
    expect(coverScale({ width: 1200, height: 800 }, squareViewport)).toBeCloseTo(360 / 800);
  });

  it('covers the frame on the smaller axis (portrait into square)', () => {
    expect(coverScale({ width: 800, height: 1200 }, squareViewport)).toBeCloseTo(360 / 800);
  });

  it('falls back to 1 for degenerate sizes', () => {
    expect(coverScale({ width: 0, height: 0 }, squareViewport)).toBe(1);
    expect(coverScale({ width: 100, height: 100 }, { width: 0, height: 0 })).toBe(1);
  });
});

describe('clampTransform', () => {
  it('keeps zoom inside [1, MAX_ZOOM] and centres an unzoomed image exactly', () => {
    const clamped = clampTransform({ width: 1200, height: 800 }, squareViewport, {
      zoom: 0.4,
      offsetX: 9999,
      offsetY: -9999,
    });
    expect(clamped.zoom).toBe(1);
    // Horizontal overflow at zoom 1: (1200 * 0.45 - 360) / 2 = 90px.
    expect(clamped.offsetX).toBeCloseTo(90);
    // Vertical axis is exactly covered → no vertical pan is possible.
    expect(clamped.offsetY).toBe(0);
    expect(clampTransform({ width: 1200, height: 800 }, squareViewport, { ...DEFAULT_TRANSFORM, zoom: 99 }).zoom).toBe(MAX_ZOOM);
  });

  it('allows more pan as the image overflows more at higher zoom', () => {
    const image = { width: 800, height: 800 };
    const atOne = maxOffsets(image, squareViewport, 1);
    const atTwo = maxOffsets(image, squareViewport, 2);
    expect(atOne).toEqual({ x: 0, y: 0 });
    expect(atTwo).toEqual({ x: 180, y: 180 });
  });
});

describe('computeCropRect', () => {
  it('returns the centred square of a landscape image at zoom 1', () => {
    const rect = computeCropRect({ width: 1200, height: 800 }, squareViewport, DEFAULT_TRANSFORM);
    expect(rect).toEqual({ x: 200, y: 0, width: 800, height: 800 });
  });

  it('returns the centred full frame of a matching-aspect image', () => {
    const rect = computeCropRect({ width: 900, height: 300 }, wideViewport, DEFAULT_TRANSFORM);
    expect(rect).toEqual({ x: 0, y: 0, width: 900, height: 300 });
  });

  it('zooming in shrinks the source rect around the centre', () => {
    const rect = computeCropRect({ width: 1200, height: 800 }, squareViewport, {
      zoom: 2,
      offsetX: 0,
      offsetY: 0,
    });
    expect(rect.width).toBe(400);
    expect(rect.height).toBe(400);
    expect(rect.x).toBe(400);
    expect(rect.y).toBe(200);
  });

  it('panning right shows the right part of the image', () => {
    // Drag the image to the left (negative offset) reveals its right edge.
    const rect = computeCropRect({ width: 1200, height: 800 }, squareViewport, {
      zoom: 1,
      offsetX: -90,
      offsetY: 0,
    });
    expect(rect.x).toBe(400);
    expect(rect.width).toBe(800);
  });

  it('never returns a rect outside the image bounds', () => {
    const image = { width: 1024, height: 768 };
    for (const zoom of [1, 1.3, 2.7, MAX_ZOOM]) {
      for (const offsetX of [-9999, -50, 0, 50, 9999]) {
        for (const offsetY of [-9999, 0, 9999]) {
          const rect = computeCropRect(image, squareViewport, { zoom, offsetX, offsetY });
          expect(rect.x).toBeGreaterThanOrEqual(0);
          expect(rect.y).toBeGreaterThanOrEqual(0);
          expect(rect.x + rect.width).toBeLessThanOrEqual(image.width);
          expect(rect.y + rect.height).toBeLessThanOrEqual(image.height);
          expect(rect.width).toBeGreaterThan(0);
          expect(rect.height).toBeGreaterThan(0);
        }
      }
    }
  });

  it('keeps the crop aspect ratio of the frame', () => {
    const rect = computeCropRect({ width: 4000, height: 3000 }, wideViewport, {
      zoom: 1.5,
      offsetX: 40,
      offsetY: -30,
    });
    expect(rect.width / rect.height).toBeCloseTo(wideViewport.width / wideViewport.height, 1);
  });

  it('upscales small images to fill the frame', () => {
    const rect = computeCropRect({ width: 100, height: 100 }, squareViewport, DEFAULT_TRANSFORM);
    expect(rect).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});

/**
 * Pure crop math of `ImageCropModal` (no DOM, no canvas — unit-testable).
 *
 * Coordinate model: the crop frame ("viewport") is the visible stage of the
 * modal (e.g. 360×360 for a square avatar crop). The image is scaled by
 * `coverScale * zoom` and shifted by `offsetX/offsetY` **in viewport pixels**
 * relative to its centred position. `computeCropRect` maps that view onto the
 * source image pixels; the uploader re-encodes exactly this rectangle.
 */

/** Intrinsic source image size in pixels. */
export interface ImageSize {
  width: number;
  height: number;
}

/** Size of the visible crop frame in CSS pixels. */
export interface CropViewport {
  width: number;
  height: number;
}

/** Pan/zoom state of the image inside the crop frame. */
export interface CropTransform {
  /** Zoom factor relative to "cover the frame" (1 = no zoom-in). */
  zoom: number;
  /** Horizontal shift in viewport pixels (positive = image moves right). */
  offsetX: number;
  /** Vertical shift in viewport pixels (positive = image moves down). */
  offsetY: number;
}

/** Source-pixel rectangle that the uploader cuts out. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

/** Centred, unzoomed starting state. */
export const DEFAULT_TRANSFORM: CropTransform = { zoom: 1, offsetX: 0, offsetY: 0 };

/** Numeric clamp helper (normalises `-0` to `0`). */
function clamp(value: number, min: number, max: number): number {
  const result = Math.min(max, Math.max(min, value));
  return result === 0 ? 0 : result;
}

/**
 * Scale that makes the image exactly cover the frame at zoom 1
 * (`max` of the two axis ratios — the smaller axis overflows).
 */
export function coverScale(image: ImageSize, viewport: CropViewport): number {
  if (image.width <= 0 || image.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return 1;
  }
  return Math.max(viewport.width / image.width, viewport.height / image.height);
}

/**
 * Maximum pan offsets (in viewport pixels) at `zoom`; both are ≥ 0 so a
 * zoomed-out image can never expose an empty edge inside the frame.
 */
export function maxOffsets(
  image: ImageSize,
  viewport: CropViewport,
  zoom: number,
): { x: number; y: number } {
  const scale = coverScale(image, viewport) * zoom;
  return {
    x: Math.max(0, (image.width * scale - viewport.width) / 2),
    y: Math.max(0, (image.height * scale - viewport.height) / 2),
  };
}

/** Clamps zoom into `[MIN_ZOOM, MAX_ZOOM]` and pan into the valid range. */
export function clampTransform(
  image: ImageSize,
  viewport: CropViewport,
  transform: CropTransform,
): CropTransform {
  const zoom = clamp(transform.zoom, MIN_ZOOM, MAX_ZOOM);
  const limits = maxOffsets(image, viewport, zoom);
  return {
    zoom,
    offsetX: clamp(transform.offsetX, -limits.x, limits.x),
    offsetY: clamp(transform.offsetY, -limits.y, limits.y),
  };
}

/**
 * Maps the current view onto a source-pixel rectangle (integers, always
 * inside the image). Rounding is corrected against the image bounds so
 * `x + width <= image.width` holds even for fractional scales.
 */
export function computeCropRect(
  image: ImageSize,
  viewport: CropViewport,
  transform: CropTransform,
): CropRect {
  const { zoom, offsetX, offsetY } = clampTransform(image, viewport, transform);
  const scale = coverScale(image, viewport) * zoom;

  // Top-left of the scaled image in viewport coordinates.
  const imageLeft = (viewport.width - image.width * scale) / 2 + offsetX;
  const imageTop = (viewport.height - image.height * scale) / 2 + offsetY;

  const sourceX = clamp(-imageLeft / scale, 0, image.width);
  const sourceY = clamp(-imageTop / scale, 0, image.height);

  const x = clamp(Math.round(sourceX), 0, Math.max(0, image.width - 1));
  const y = clamp(Math.round(sourceY), 0, Math.max(0, image.height - 1));
  const width = clamp(Math.round(viewport.width / scale), 1, image.width - x);
  const height = clamp(Math.round(viewport.height / scale), 1, image.height - y);

  return { x, y, width, height };
}

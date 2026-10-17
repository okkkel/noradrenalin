import { useCallback, useEffect, useState } from 'react';
import type { Video } from '../../../core/types';

/** Layout orientation of a feed video's frame. */
export type VideoOrientation = 'portrait' | 'landscape';

/**
 * Classifies measured pixels: portrait frames (taller than wide) keep the
 * 9:16 docking box; square and wider frames count as landscape and use the
 * wide stage presentation. Returns `null` for unusable measurements.
 */
export function orientationFromSize(width: number, height: number): VideoOrientation | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return width >= height ? 'landscape' : 'portrait';
}

/**
 * Detects whether a feed video is portrait or landscape.
 *
 * The generated thumbnail has the video frame's orientation, so an off-DOM
 * `Image` probe resolves it without downloading any stream bytes (the poster
 * is fetched by the browser anyway). Videos without a usable thumbnail are
 * corrected from the media element's metadata via `reportSize` as soon as
 * they stream. Defaults to `portrait` — the established 9:16 docking layout —
 * until a measurement is known, so touch/snap behaviour never regresses.
 */
export function useVideoOrientation(video: Pick<Video, 'thumbnailUrl'>): {
  orientation: VideoOrientation;
  reportSize: (width: number, height: number) => void;
  /**
   * Intrinsic width/height ratio of the measured frame (`null` until a
   * measurement is available). Used to anchor overlays to the rendered video
   * rectangle when a wide stage letterboxes the frame (`object-fit: contain`).
   */
  frameAspectRatio: number | null;
} {
  const thumbnailUrl = video.thumbnailUrl ?? null;
  /** Last measurement plus the thumbnail URL it belongs to. */
  const [measured, setMeasured] = useState<{
    url: string | null;
    orientation: VideoOrientation;
    aspectRatio: number | null;
  } | null>(null);

  /** Positive width/height ratio, or `null` for unusable measurements. */
  const aspectRatioFromSize = (width: number, height: number): number | null => {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return null;
    }
    return width / height;
  };

  // Thumbnail probe: `naturalWidth/Height` mirror the video frame's size.
  useEffect(() => {
    if (!thumbnailUrl || typeof Image === 'undefined') return;
    let cancelled = false;
    const probe = new Image();
    probe.onload = () => {
      if (cancelled) return;
      const detected = orientationFromSize(probe.naturalWidth, probe.naturalHeight);
      if (detected) {
        setMeasured({
          url: thumbnailUrl,
          orientation: detected,
          aspectRatio: aspectRatioFromSize(probe.naturalWidth, probe.naturalHeight),
        });
      }
    };
    probe.src = thumbnailUrl;
    return () => {
      cancelled = true;
      probe.onload = null;
    };
  }, [thumbnailUrl]);

  /** Metadata fallback: `videoWidth/Height` reported by the media element. */
  const reportSize = useCallback(
    (width: number, height: number) => {
      const detected = orientationFromSize(width, height);
      if (detected) {
        setMeasured({
          url: thumbnailUrl,
          orientation: detected,
          aspectRatio: aspectRatioFromSize(width, height),
        });
      }
    },
    [thumbnailUrl],
  );

  const aspectRatioFromThumbnail = measured?.url === thumbnailUrl ? measured.aspectRatio : null;
  const orientation = measured?.url === thumbnailUrl ? measured.orientation : 'portrait';
  return { orientation, reportSize, frameAspectRatio: aspectRatioFromThumbnail };
}

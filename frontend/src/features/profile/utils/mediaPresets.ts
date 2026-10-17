/**
 * Output constraints of the profile media pipelines.
 *
 * The generic encode machinery lives in `core/media/imageProcessing.ts`; the
 * presets stay next to the feature that owns them.
 */

import type { EncodePreset } from '../../../core/media/imageProcessing';

/** Avatar output: 512×512 max, WebP quality 0.85 (≈30–150 KB). */
export const AVATAR_PRESET: EncodePreset = { maxWidth: 512, maxHeight: 512, quality: 0.85 };

/** Banner output: 1920×640 max (the 3:1 crop frame), WebP quality 0.85. */
export const BANNER_PRESET: EncodePreset = { maxWidth: 1920, maxHeight: 640, quality: 0.85 };

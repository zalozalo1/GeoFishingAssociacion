/** Tallest a journal photo may render; anything taller is cropped instead of filling the whole screen. */
export const MIN_PHOTO_ASPECT_RATIO = 3 / 4;
/** Widest a journal photo may render, so panoramas keep a readable height. */
export const MAX_PHOTO_ASPECT_RATIO = 16 / 9;
/** Used until the real dimensions arrive with the loaded image. */
export const DEFAULT_PHOTO_ASPECT_RATIO = 4 / 3;

const MAX_CACHED_RATIOS = 300;

/**
 * Turns intrinsic pixel dimensions into the width/height ratio a card should render at,
 * or null when the image did not report usable dimensions.
 */
export function clampPhotoAspectRatio(width: unknown, height: unknown): number | null {
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return Math.min(MAX_PHOTO_ASPECT_RATIO, Math.max(MIN_PHOTO_ASPECT_RATIO, width / height));
}

const ratios = new Map<string, number>();

/** Remembers resolved ratios so a recycled list row renders at its final height straight away. */
export function rememberPhotoAspectRatio(key: string, ratio: number): void {
  if (ratios.size >= MAX_CACHED_RATIOS) {
    const oldest = ratios.keys().next();
    if (!oldest.done) ratios.delete(oldest.value);
  }
  ratios.delete(key);
  ratios.set(key, ratio);
}

export function recallPhotoAspectRatio(key: string): number | null {
  return ratios.get(key) ?? null;
}

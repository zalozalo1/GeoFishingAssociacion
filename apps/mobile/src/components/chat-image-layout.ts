export const CHAT_MEDIA_MAX_WIDTH = 258;
export const CHAT_MEDIA_MAX_HEIGHT = 320;
export const CHAT_IMAGE_FRAME_WIDTH = CHAT_MEDIA_MAX_WIDTH;
export const CHAT_IMAGE_GRID_GAP = 2;
export const CHAT_IMAGE_GRID_CELL_SIZE =
  (CHAT_IMAGE_FRAME_WIDTH - CHAT_IMAGE_GRID_GAP) / 2;

const MIN_CHAT_MEDIA_ASPECT_RATIO = 1 / 2;
const MAX_CHAT_MEDIA_ASPECT_RATIO = 2;
const DEFAULT_CHAT_MEDIA_ASPECT_RATIO = 4 / 3;

export interface ChatMediaFrameSize {
  width: number;
  height: number;
}

/**
 * Fits one image or video inside a bounded chat frame while preserving its shape.
 * Only unusually tall or wide media is cropped to keep the message usable.
 */
export function chatMediaFrameSize(
  width: number | null | undefined,
  height: number | null | undefined,
): ChatMediaFrameSize {
  const hasDimensions =
    typeof width === "number" &&
    Number.isFinite(width) &&
    width > 0 &&
    typeof height === "number" &&
    Number.isFinite(height) &&
    height > 0;
  const ratio = hasDimensions
    ? Math.min(
        MAX_CHAT_MEDIA_ASPECT_RATIO,
        Math.max(MIN_CHAT_MEDIA_ASPECT_RATIO, width / height),
      )
    : DEFAULT_CHAT_MEDIA_ASPECT_RATIO;

  const frameWidth = Math.min(
    CHAT_MEDIA_MAX_WIDTH,
    CHAT_MEDIA_MAX_HEIGHT * ratio,
  );

  return {
    width: Math.round(frameWidth),
    height: Math.round(frameWidth / ratio),
  };
}

/** Two thumbnails use one row; three or four use a complete two-row frame. */
export function chatImageGridFrameHeight(imageCount: number): number {
  const rows = imageCount > 2 ? 2 : 1;
  return rows * CHAT_IMAGE_GRID_CELL_SIZE + (rows - 1) * CHAT_IMAGE_GRID_GAP;
}

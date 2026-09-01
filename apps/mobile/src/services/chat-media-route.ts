import type { ChatAttachment } from "@/services/chat-contract";

export interface ChatMediaRouteImage {
  id: string;
  fileName: string;
  contentType: string;
  width: number | null;
  height: number | null;
}

const MAX_CHAT_ROUTE_IMAGES = 4;

export function serializeChatMediaRouteImages(
  attachments: Pick<
    ChatAttachment,
    "id" | "fileName" | "contentType" | "width" | "height"
  >[],
): string {
  return JSON.stringify(
    attachments
      .slice(0, MAX_CHAT_ROUTE_IMAGES)
      .map(({ id, fileName, contentType, width, height }) => ({
        id,
        fileName,
        contentType,
        width,
        height,
      })),
  );
}

/** Route params are untrusted strings, so only the small image contract crosses screens. */
export function parseChatMediaRouteImages(
  value: string | undefined,
): ChatMediaRouteImage[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const images: ChatMediaRouteImage[] = [];
    for (const item of parsed) {
      if (images.length >= MAX_CHAT_ROUTE_IMAGES) break;
      if (!item || typeof item !== "object" || !("id" in item)) continue;
      const id = (item as { id?: unknown }).id;
      if (typeof id !== "string" || !id || seen.has(id)) continue;
      const width = (item as { width?: unknown }).width;
      const height = (item as { height?: unknown }).height;
      const routeFileName = (item as { fileName?: unknown }).fileName;
      const routeContentType = (item as { contentType?: unknown }).contentType;
      const fileName =
        typeof routeFileName === "string" &&
        routeFileName.length > 0 &&
        routeFileName.length <= 120
          ? routeFileName
          : `${id}.jpg`;
      const contentType =
        routeContentType === "image/png" ||
        routeContentType === "image/webp" ||
        routeContentType === "image/jpeg"
          ? routeContentType
          : "image/jpeg";
      images.push({
        id,
        fileName,
        contentType,
        width: typeof width === "number" && width > 0 ? width : null,
        height: typeof height === "number" && height > 0 ? height : null,
      });
      seen.add(id);
    }
    return images;
  } catch {
    return [];
  }
}

export function chatMediaAspectRatio(image: ChatMediaRouteImage): number {
  if (!image.width || !image.height) return 4 / 3;
  return Math.min(16 / 9, Math.max(3 / 4, image.width / image.height));
}

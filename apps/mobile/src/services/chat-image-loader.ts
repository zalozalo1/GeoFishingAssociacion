import { File, Paths } from "expo-file-system";

import { authorizedFetch } from "./api";
import { chatAttachmentContentPath } from "./chat-api";
import { createChatImageCache, type ChatImageRequest } from "./chat-image-cache";
import { assertSessionGeneration, subscribeToSessionIdentity } from "./token-storage";

const PREFIX = "chat-attachment-image-";
const MAX_CACHE_BYTES = 96 * 1024 * 1024;

function imageFile(request: ChatImageRequest): File {
  const parts = [request.accountId, request.chatId, request.attachmentId]
    .map((value) => encodeURIComponent(value));
  return new File(Paths.cache, `${PREFIX}${parts.join("_")}-${request.preview ? "preview" : "full"}.jpg`);
}

function trimCache(keepUri: string): void {
  try {
    const files = Paths.cache.list().filter((entry): entry is File =>
      entry instanceof File && entry.name.startsWith(PREFIX));
    let total = files.reduce((sum, file) => sum + file.size, 0);
    files.sort((a, b) => (a.modificationTime ?? 0) - (b.modificationTime ?? 0));
    for (const file of files) {
      if (total <= MAX_CACHE_BYTES) break;
      if (file.uri === keepUri) continue;
      const size = file.size;
      file.delete();
      total -= size;
    }
  } catch { /* The OS can evict cache files at any point. */ }
}

export function invalidateChatImage(request: ChatImageRequest): void {
  try {
    const file = imageFile(request);
    if (file.exists) file.delete();
  } catch { /* Retry can replace a corrupt cache entry. */ }
}

export const chatImageLoader = createChatImageCache({
  assertSession: assertSessionGeneration,
  read: (request) => {
    try {
      const file = imageFile(request);
      return file.exists && file.size > 0 ? file.uri : null;
    } catch { return null; }
  },
  download: async (request, signal, assertCurrent) => {
    const path = chatAttachmentContentPath(request.chatId, request.attachmentId)
      + (request.preview ? "?variant=preview" : "");
    const response = await authorizedFetch(path, { signal }, true, 120_000);
    if (!response.ok) throw new Error(`Image request failed (${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength) throw new Error("Image response was empty");
    // Fetch resolves before body consumption. Logout during that read must not recreate
    // private files after the session cleanup has already run.
    assertCurrent();
    const file = imageFile(request);
    try {
      file.write(bytes);
    } catch (error) {
      invalidateChatImage(request);
      throw error;
    }
    trimCache(file.uri);
    return file.uri;
  },
});

subscribeToSessionIdentity(() => chatImageLoader.cancel());

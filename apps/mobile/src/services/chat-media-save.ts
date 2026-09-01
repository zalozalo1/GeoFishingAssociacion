import { File } from "expo-file-system";

import { apiUrl, refreshAccessTokenNow } from "@/services/api";
import { chatAttachmentContentPath } from "@/services/chat-api";
import type { ChatAttachment } from "@/services/chat-contract";
import { chatAttachmentDownloadDestination } from "@/services/chat-media-cache";
import { getAccessToken } from "@/services/token-storage";

export type SavableChatMedia = Pick<
  ChatAttachment,
  "id" | "kind" | "fileName" | "contentType"
>;

export interface ChatMediaSaveResult {
  saved: number;
  failed: number;
}

export class ChatMediaLibraryPermissionError extends Error {
  constructor() {
    super("Media library permission was not granted.");
    this.name = "ChatMediaLibraryPermissionError";
  }
}

export class ChatMediaLibraryUnavailableError extends Error {
  constructor() {
    super("This app build cannot save media to the device library.");
    this.name = "ChatMediaLibraryUnavailableError";
  }
}

export async function downloadChatAttachment(
  chatId: string,
  attachment: Pick<ChatAttachment, "id" | "fileName" | "contentType">,
): Promise<File> {
  const destination = chatAttachmentDownloadDestination(attachment);
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await getAccessToken();
    if (!token) throw new Error("Your session is no longer available");
    try {
      return await File.downloadFileAsync(
        apiUrl(chatAttachmentContentPath(chatId, attachment.id)),
        destination,
        {
          headers: { Authorization: `Bearer ${token}` },
          idempotent: true,
        },
      );
    } catch (error) {
      lastError = error;
      if (attempt === 0 && (await refreshAccessTokenNow())) continue;
      try {
        if (destination.exists) destination.delete();
      } catch {
        // Android may leave a partial download; cleanup is best effort.
      }
      break;
    }
  }
  throw lastError;
}

/** Downloads authenticated chat media and writes it to the device Photos/Gallery. */
export async function saveChatMediaToLibrary(
  chatId: string,
  attachments: readonly SavableChatMedia[],
): Promise<ChatMediaSaveResult> {
  const media = attachments.filter(
    (attachment) =>
      attachment.kind === "image" || attachment.kind === "video",
  );
  if (!media.length) return { saved: 0, failed: 0 };

  let mediaLibrary: typeof import("expo-media-library/legacy");
  try {
    // Load on demand so an older development client can still open every chat route.
    // SDK 57's default entry requires ExpoMediaLibraryNext, which is absent from
    // Expo Go and from development clients built before the dependency was installed.
    mediaLibrary = await import("expo-media-library/legacy");
  } catch {
    throw new ChatMediaLibraryUnavailableError();
  }
  const granularPermissions = [
    ...(media.some((attachment) => attachment.kind === "image")
      ? (["photo"] as const)
      : []),
    ...(media.some((attachment) => attachment.kind === "video")
      ? (["video"] as const)
      : []),
  ];
  const permission = await mediaLibrary.requestPermissionsAsync(
    true,
    granularPermissions,
  );
  if (!permission.granted) throw new ChatMediaLibraryPermissionError();

  let saved = 0;
  let failed = 0;
  let firstError: unknown;
  for (const attachment of media) {
    try {
      const file = await downloadChatAttachment(chatId, attachment);
      await mediaLibrary.saveToLibraryAsync(file.uri);
      saved += 1;
    } catch (error) {
      firstError ??= error;
      failed += 1;
    }
  }
  if (!saved && firstError) throw firstError;
  return { saved, failed };
}

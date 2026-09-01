import { File, Paths } from "expo-file-system";

import type { ChatAttachment } from "./chat-contract";

const CHAT_ATTACHMENT_CACHE_PREFIX = "chat-attachment-";

function safeExtension(fileName: string): string {
  const match = /\.([a-z0-9]{1,12})$/i.exec(fileName);
  return match ? `.${match[1]!.toLowerCase()}` : "";
}

function extensionForContentType(contentType: string): string {
  const normalized = contentType.split(";", 1)[0]?.trim().toLowerCase();
  if (normalized === "image/jpeg") return ".jpg";
  if (normalized === "image/png") return ".png";
  if (normalized === "image/webp") return ".webp";
  if (normalized === "video/quicktime") return ".mov";
  if (normalized === "video/mp4") return ".mp4";
  return "";
}

/** Use only server-issued ids in cache paths; the member-facing name is display text. */
export function chatAttachmentDownloadDestination(
  attachment: Pick<ChatAttachment, "id" | "fileName" | "contentType">,
): File {
  const safeId = attachment.id.replace(/[^a-z0-9-]/gi, "") || "unknown";
  const extension =
    extensionForContentType(attachment.contentType) ||
    safeExtension(attachment.fileName);
  return new File(
    Paths.cache,
    `${CHAT_ATTACHMENT_CACHE_PREFIX}${safeId}${extension}`,
  );
}

/** Prevent one signed-in account's downloaded chat files crossing an account boundary. */
export function clearChatAttachmentDownloadCache(): void {
  try {
    for (const entry of Paths.cache.list()) {
      if (
        entry instanceof File &&
        entry.name.startsWith(CHAT_ATTACHMENT_CACHE_PREFIX)
      ) {
        entry.delete();
      }
    }
  } catch {
    // Cache cleanup is best effort and the OS may already have removed these files.
  }
}

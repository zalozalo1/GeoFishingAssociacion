import type { ChatAttachmentKind } from "./chat-contract";

export const CHAT_MAX_ATTACHMENTS = 4;
export const CHAT_MAX_COMBINED_BYTES = 40 * 1024 * 1024;
export const CHAT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const CHAT_MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const CHAT_MAX_VIDEO_MS = 60_000;
export const CHAT_MAX_VOICE_BYTES = 10 * 1024 * 1024;
export const CHAT_MAX_VOICE_MS = 5 * 60_000;
export const CHAT_MAX_FILE_BYTES = 10 * 1024 * 1024;

export const CHAT_FILE_TYPES = [
  "application/pdf",
  "text/plain",
  "text/csv",
] as const;

export interface ChatAttachmentMetadata {
  kind: ChatAttachmentKind;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

export type ChatMediaErrorCode =
  | "attachment_count"
  | "attachment_mix"
  | "combined_size"
  | "image_size"
  | "video_format"
  | "video_size"
  | "video_duration"
  | "voice_format"
  | "voice_size"
  | "voice_duration"
  | "file_format"
  | "file_size"
  | "empty_file";

export class ChatMediaError extends Error {
  constructor(readonly code: ChatMediaErrorCode, message: string) {
    super(message);
    this.name = "ChatMediaError";
  }
}

const FILE_MIME_BY_EXTENSION: Record<string, (typeof CHAT_FILE_TYPES)[number]> = {
  csv: "text/csv",
  pdf: "application/pdf",
  txt: "text/plain",
};

const VIDEO_MIME_BY_EXTENSION: Record<string, string> = {
  m4v: "video/mp4",
  mov: "video/quicktime",
  mp4: "video/mp4",
};

function extensionOf(name: string): string {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

export function normalizeAttachmentFileName(name: string, fallback: string): string {
  const cleaned = name
    .normalize("NFKC")
    // Strip control/format characters, including bidi overrides that can make an
    // innocuous extension appear to be a different file type in the composer.
    .replace(
      /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,
      "",
    )
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim();
  const resolved = cleaned || fallback;
  if (resolved.length <= 120) return resolved;
  const extension = extensionOf(resolved);
  const suffix = extension ? `.${extension.slice(0, 12)}` : "";
  return `${resolved.slice(0, 120 - suffix.length)}${suffix}`;
}

export function resolveVideoMimeType(
  declared: string | null | undefined,
  fileName: string,
): string | null {
  const normalized = declared?.split(";", 1)[0]?.trim().toLowerCase();
  if (normalized === "video/mp4" || normalized === "video/quicktime")
    return normalized;
  return VIDEO_MIME_BY_EXTENSION[extensionOf(fileName)] ?? null;
}

export function resolveFileMimeType(
  declared: string | null | undefined,
  fileName: string,
): (typeof CHAT_FILE_TYPES)[number] | null {
  const normalized = declared?.split(";", 1)[0]?.trim().toLowerCase();
  if ((CHAT_FILE_TYPES as readonly string[]).includes(normalized ?? "")) {
    return normalized as (typeof CHAT_FILE_TYPES)[number];
  }
  return FILE_MIME_BY_EXTENSION[extensionOf(fileName)] ?? null;
}

export function validateChatAttachment(metadata: ChatAttachmentMetadata): void {
  if (!Number.isFinite(metadata.byteSize) || metadata.byteSize <= 0) {
    throw new ChatMediaError("empty_file", "That file is empty or cannot be read.");
  }
  if (metadata.kind === "image" && metadata.byteSize > CHAT_MAX_IMAGE_BYTES) {
    throw new ChatMediaError("image_size", "Images can be up to 10 MB.");
  }
  if (metadata.kind === "video") {
    if (!resolveVideoMimeType(metadata.mimeType, metadata.fileName)) {
      throw new ChatMediaError(
        "video_format",
        "Choose an MP4 or MOV video.",
      );
    }
    if (metadata.byteSize > CHAT_MAX_VIDEO_BYTES) {
      throw new ChatMediaError("video_size", "Videos can be up to 25 MB.");
    }
    if (metadata.durationMs !== null && metadata.durationMs > CHAT_MAX_VIDEO_MS) {
      throw new ChatMediaError(
        "video_duration",
        "Videos can be up to 60 seconds long.",
      );
    }
  }
  if (metadata.kind === "voice") {
    if (
      metadata.mimeType !== "audio/mp4" &&
      metadata.mimeType !== "audio/webm"
    ) {
      throw new ChatMediaError(
        "voice_format",
        "That voice-message format is not supported.",
      );
    }
    if (metadata.byteSize > CHAT_MAX_VOICE_BYTES) {
      throw new ChatMediaError(
        "voice_size",
        "Voice messages can be up to 10 MB.",
      );
    }
    if (metadata.durationMs === null || metadata.durationMs > CHAT_MAX_VOICE_MS) {
      throw new ChatMediaError(
        "voice_duration",
        "Voice messages can be up to 5 minutes long.",
      );
    }
  }
  if (metadata.kind === "file") {
    if (!resolveFileMimeType(metadata.mimeType, metadata.fileName)) {
      throw new ChatMediaError(
        "file_format",
        "Choose a PDF, TXT, or CSV file.",
      );
    }
    if (metadata.byteSize > CHAT_MAX_FILE_BYTES) {
      throw new ChatMediaError("file_size", "Files can be up to 10 MB.");
    }
  }
}

/** Images may form a four-item grid. Every heavier attachment travels by itself. */
export function validateChatAttachmentSet(
  attachments: readonly ChatAttachmentMetadata[],
): void {
  if (attachments.length > CHAT_MAX_ATTACHMENTS) {
    throw new ChatMediaError(
      "attachment_count",
      "A message can contain up to 4 photos.",
    );
  }
  if (
    attachments.some((attachment) => attachment.kind !== "image") &&
    attachments.length !== 1
  ) {
    throw new ChatMediaError(
      "attachment_mix",
      "Send a video, voice message, or file by itself.",
    );
  }
  const total = attachments.reduce(
    (sum, attachment) => sum + attachment.byteSize,
    0,
  );
  if (total > CHAT_MAX_COMBINED_BYTES) {
    throw new ChatMediaError(
      "combined_size",
      "Attachments in one message can total up to 40 MB.",
    );
  }
  attachments.forEach(validateChatAttachment);
}

export function humanFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function clockDuration(durationMs: number | null): string {
  const seconds = Math.max(0, Math.round((durationMs ?? 0) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

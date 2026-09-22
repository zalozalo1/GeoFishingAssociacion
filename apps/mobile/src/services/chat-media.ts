import * as DocumentPicker from "expo-document-picker";
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";

import type { ChatAttachmentKind } from "./chat-contract";
import {
  CHAT_FILE_TYPES,
  CHAT_MAX_ATTACHMENTS,
  CHAT_MAX_VIDEO_MS,
  ChatMediaError,
  normalizeAttachmentFileName,
  resolveFileMimeType,
  resolveVideoMimeType,
  validateChatAttachment,
  validateChatAttachmentSet,
  type ChatAttachmentMetadata,
} from "./chat-media-policy";

const MAX_IMAGE_DIMENSION = 1920;
const JPEG_QUALITY = 0.82;

export interface ChatAttachmentDraft extends ChatAttachmentMetadata {
  id: string;
  uri: string;
  /** Only app-owned cache copies are removed after acknowledgement or explicit discard. */
  ownedLocalFile: boolean;
  /** Optional small JPEG used in conversation bubbles; the full image is preserved. */
  previewUri?: string;
}

function readableSize(uri: string, reported?: number | null): number {
  if (reported != null && Number.isFinite(reported) && reported > 0) return reported;
  const file = new File(uri);
  return file.exists ? file.size : 0;
}

function pickerUriIsAppOwned(uri: string): boolean {
  if (Platform.OS === "web") return uri.startsWith("blob:");
  try {
    return uri.startsWith(Paths.cache.uri);
  } catch {
    return false;
  }
}

/** Remove a local cache/blob URI only after its ownership has transferred to chat. */
export function cleanupChatOwnedUri(uri: string): void {
  if (Platform.OS === "web" && uri.startsWith("blob:")) {
    URL.revokeObjectURL(uri);
    return;
  }
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Cache cleanup is best effort; the operating system may already have evicted it.
  }
}

async function requestPermission(source: "camera" | "library"): Promise<void> {
  const permission =
    source === "camera"
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new ChatMediaError(
      "file_format",
      source === "camera"
        ? "Camera permission was not granted."
        : "Photo-library permission was not granted.",
    );
  }
}

async function imageDraft(asset: ImagePicker.ImagePickerAsset): Promise<ChatAttachmentDraft> {
  const context = ImageManipulator.manipulate(asset.uri);
  if (Math.max(asset.width, asset.height) > MAX_IMAGE_DIMENSION) {
    if (asset.width >= asset.height)
      context.resize({ width: MAX_IMAGE_DIMENSION, height: null });
    else context.resize({ width: null, height: MAX_IMAGE_DIMENSION });
  }
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({
    compress: JPEG_QUALITY,
    format: SaveFormat.JPEG,
  });
  const id = randomUUID();
  const draft: ChatAttachmentDraft = {
    id,
    kind: "image",
    uri: saved.uri,
    ownedLocalFile: true,
    fileName: `${id}.jpg`,
    mimeType: "image/jpeg",
    byteSize: readableSize(saved.uri),
    width: saved.width,
    height: saved.height,
    durationMs: null,
  };
  try {
    validateChatAttachment(draft);
    // Previews are optional: an encoder failure must not prevent sending the photo.
    try {
      const previewContext = ImageManipulator.manipulate(saved.uri);
      if (Math.max(saved.width, saved.height) > 640) {
        previewContext.resize(saved.width >= saved.height
          ? { width: 640, height: null } : { width: null, height: 640 });
      }
      const previewImage = await previewContext.renderAsync();
      const preview = await previewImage.saveAsync({ compress: 0.65, format: SaveFormat.JPEG });
      const previewSize = readableSize(preview.uri);
      if (previewSize > 0 && previewSize <= 256 * 1024 && previewSize < draft.byteSize) {
        draft.previewUri = preview.uri;
      } else cleanupChatOwnedUri(preview.uri);
    } catch { /* Full-size attachment remains available. */ }
    return draft;
  } catch (error) {
    cleanupChatOwnedUri(saved.uri);
    throw error;
  }
}

function videoDraft(asset: ImagePicker.ImagePickerAsset): ChatAttachmentDraft {
  const sourceName = asset.fileName ?? asset.uri;
  const mimeType = resolveVideoMimeType(asset.mimeType, sourceName);
  if (!mimeType) {
    throw new ChatMediaError("video_format", "Choose an MP4 or MOV video.");
  }
  const id = randomUUID();
  const extension = mimeType === "video/quicktime" ? "mov" : "mp4";
  const draft: ChatAttachmentDraft = {
    id,
    kind: "video",
    uri: asset.uri,
    ownedLocalFile: pickerUriIsAppOwned(asset.uri),
    fileName: `${id}.${extension}`,
    mimeType,
    byteSize: readableSize(asset.uri, asset.fileSize),
    width: asset.width || null,
    height: asset.height || null,
    durationMs: asset.duration ?? null,
  };
  try {
    validateChatAttachment(draft);
    return draft;
  } catch (error) {
    cleanupChatDraft(draft);
    throw error;
  }
}

async function pickerAssetDraft(
  asset: ImagePicker.ImagePickerAsset,
): Promise<ChatAttachmentDraft> {
  return asset.type === "video" ? videoDraft(asset) : imageDraft(asset);
}

export async function pickChatPhoto(
  source: "camera" | "library",
): Promise<ChatAttachmentDraft | null> {
  await requestPermission(source);
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    quality: 1,
    selectionLimit: 1,
  };
  const result =
    source === "camera"
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets[0]) return null;
  return imageDraft(result.assets[0]);
}

export async function pickChatPhotosOrVideo(
  limit = CHAT_MAX_ATTACHMENTS,
): Promise<ChatAttachmentDraft[]> {
  await requestPermission("library");
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsMultipleSelection: true,
    orderedSelection: true,
    selectionLimit: Math.min(CHAT_MAX_ATTACHMENTS, Math.max(1, limit)),
    quality: 1,
    videoMaxDuration: CHAT_MAX_VIDEO_MS / 1000,
  });
  if (result.canceled) return [];
  if (result.assets.some((asset) => asset.type === "video") && result.assets.length > 1) {
    throw new ChatMediaError(
      "attachment_mix",
      "Choose one video by itself.",
    );
  }
  const drafts: ChatAttachmentDraft[] = [];
  try {
    for (const asset of result.assets.slice(0, limit)) {
      drafts.push(await pickerAssetDraft(asset));
    }
    validateChatAttachmentSet(drafts);
    return drafts;
  } catch (error) {
    drafts.forEach(cleanupChatDraft);
    throw error;
  }
}

export async function recordChatVideo(): Promise<ChatAttachmentDraft | null> {
  await requestPermission("camera");
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["videos"],
    videoMaxDuration: CHAT_MAX_VIDEO_MS / 1000,
    videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
  });
  if (result.canceled || !result.assets[0]) return null;
  return videoDraft(result.assets[0]);
}

export async function pickChatFile(): Promise<ChatAttachmentDraft | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: [...CHAT_FILE_TYPES],
    multiple: false,
    copyToCacheDirectory: true,
    base64: false,
  });
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  try {
    const fileName = normalizeAttachmentFileName(asset.name, "attachment");
    const mimeType = resolveFileMimeType(asset.mimeType, fileName);
    if (!mimeType) {
      throw new ChatMediaError("file_format", "Choose a PDF, TXT, or CSV file.");
    }
    const draft: ChatAttachmentDraft = {
      id: randomUUID(),
      kind: "file",
      uri: asset.uri,
      ownedLocalFile: true,
      fileName,
      mimeType,
      byteSize: readableSize(asset.uri, asset.size),
      width: null,
      height: null,
      durationMs: null,
    };
    validateChatAttachment(draft);
    return draft;
  } catch (error) {
    cleanupChatOwnedUri(asset.uri);
    throw error;
  }
}

export async function createVoiceDraft(
  uri: string,
  durationMs: number,
): Promise<ChatAttachmentDraft> {
  const id = randomUUID();
  const web = Platform.OS === "web";
  const byteSize = web
    ? (await fetch(uri).then((response) => response.blob())).size
    : readableSize(uri);
  const draft: ChatAttachmentDraft = {
    id,
    kind: "voice",
    uri,
    ownedLocalFile: true,
    fileName: `voice-${id}.${web ? "webm" : "m4a"}`,
    mimeType: web ? "audio/webm" : "audio/mp4",
    byteSize,
    width: null,
    height: null,
    durationMs,
  };
  try {
    validateChatAttachment(draft);
    return draft;
  } catch (error) {
    cleanupChatOwnedUri(uri);
    throw error;
  }
}

export function cleanupChatDraft(draft: ChatAttachmentDraft): void {
  if (!draft.ownedLocalFile) return;
  cleanupChatOwnedUri(draft.uri);
  if (draft.previewUri) cleanupChatOwnedUri(draft.previewUri);
}

export function attachmentKindOfDraft(
  draft: ChatAttachmentDraft,
): ChatAttachmentKind {
  return draft.kind;
}

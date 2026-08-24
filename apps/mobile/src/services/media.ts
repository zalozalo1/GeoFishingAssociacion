import { randomUUID } from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import type { MediaKind, ProfileImageKind } from '@/types/models';

const MAX_IMAGE_DIMENSION = 1920;
const JPEG_QUALITY = 0.82;

/**
 * Profile images are downscaled harder than trip media.
 *
 * A trip photo is opened deliberately, once. A profile picture is drawn on every feed
 * card, comment and member row, so its cost is paid on every screen: a face at 512px and
 * a cover at 1280px are indistinguishable at the sizes they render, and are small enough
 * that the whole grid stays inside the API's 2 MB ceiling with room to spare.
 */
const PROFILE_IMAGE_DIMENSION: Record<ProfileImageKind, number> = { avatar: 512, cover: 1280 };
const PROFILE_IMAGE_ASPECT: Record<ProfileImageKind, [number, number]> = {
  avatar: [1, 1],
  cover: [16, 9],
};

/** Photos and videos share one cap: a trip holds this many items, whatever the mix. */
export const MAX_TRIP_MEDIA = 8;

/**
 * The recording ceiling, in seconds.
 *
 * A clip is uploaded and served whole, so its length is what decides whether a trip is
 * still saveable on a phone connection. A minute covers a strike or a landing; anything
 * longer belongs in a video app, not in a trip log.
 */
export const MAX_VIDEO_SECONDS = 60;
/** Matches `APP_MAX_VIDEO_BYTES`. Checked here so an oversized pick fails before upload. */
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

const VIDEO_MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  qt: 'video/quicktime',
};

/** The formats the API stores. A pick outside this set is rejected with an explanation. */
export const SUPPORTED_VIDEO_TYPES = ['video/mp4', 'video/quicktime'];

export interface MediaDraft {
  id: string;
  kind: MediaKind;
  uri: string;
  originalUri: string;
  mimeType: string;
  /** The upload filename. The API reads the declared content type, not the extension. */
  fileName: string;
  width: number;
  height: number;
  durationMs: number | null;
  capturedAt: string;
}

export class MediaPickError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaPickError';
  }
}

async function requestMediaPermission(source: 'camera' | 'library'): Promise<void> {
  const permission = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new MediaPickError('Photo permission was not granted');
}

function videoMimeType(asset: ImagePicker.ImagePickerAsset): string | null {
  const declared = asset.mimeType?.split(';', 1)[0]?.toLowerCase();
  if (declared && SUPPORTED_VIDEO_TYPES.includes(declared)) return declared;
  // Android often reports no MIME type for a library pick, so fall back to the extension.
  const extension = (asset.fileName ?? asset.uri).split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_MIME_BY_EXTENSION[extension] ?? null;
}

/**
 * Wrap a picked clip, rejecting anything the API would refuse after a long upload.
 *
 * Video is passed through untouched: re-encoding on the device is slow, and the recording
 * options below already bound what the camera produces. A library pick can still be a long
 * 4K clip, which is exactly the case these checks catch before any bytes leave the phone.
 */
function toVideoDraft(asset: ImagePicker.ImagePickerAsset): MediaDraft {
  const mimeType = videoMimeType(asset);
  if (!mimeType) {
    throw new MediaPickError('That video format is not supported. Choose an MP4 or MOV clip.');
  }
  if (asset.duration != null && asset.duration > (MAX_VIDEO_SECONDS + 1) * 1000) {
    throw new MediaPickError(`Videos can be up to ${MAX_VIDEO_SECONDS} seconds long. Trim it and try again.`);
  }
  if (asset.fileSize != null && asset.fileSize > MAX_VIDEO_BYTES) {
    const megabytes = Math.round(MAX_VIDEO_BYTES / (1024 * 1024));
    throw new MediaPickError(`Videos can be up to ${megabytes} MB. Choose a shorter clip.`);
  }
  const extension = mimeType === 'video/quicktime' ? 'mov' : 'mp4';
  const id = randomUUID();
  return {
    id,
    kind: 'video',
    uri: asset.uri,
    originalUri: asset.uri,
    mimeType,
    fileName: `${id}.${extension}`,
    width: asset.width,
    height: asset.height,
    durationMs: asset.duration ?? null,
    capturedAt: new Date().toISOString(),
  };
}

async function optimizeAsset(asset: ImagePicker.ImagePickerAsset): Promise<MediaDraft> {
  const context = ImageManipulator.manipulate(asset.uri);
  const largestDimension = Math.max(asset.width, asset.height);
  if (largestDimension > MAX_IMAGE_DIMENSION) {
    if (asset.width >= asset.height) context.resize({ width: MAX_IMAGE_DIMENSION, height: null });
    else context.resize({ width: null, height: MAX_IMAGE_DIMENSION });
  }
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG });
  const id = randomUUID();
  return {
    id,
    kind: 'image',
    uri: result.uri,
    originalUri: asset.uri,
    mimeType: 'image/jpeg',
    fileName: `${id}.jpg`,
    width: result.width,
    height: result.height,
    durationMs: null,
    capturedAt: new Date().toISOString(),
  };
}

function toDraft(asset: ImagePicker.ImagePickerAsset): Promise<MediaDraft> {
  return asset.type === 'video' ? Promise.resolve(toVideoDraft(asset)) : optimizeAsset(asset);
}

export async function pickPhotoDraft(source: 'camera' | 'library'): Promise<MediaDraft | null> {
  await requestMediaPermission(source);
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, selectionLimit: 1 });
  if (result.canceled || !result.assets[0]) return null;
  return optimizeAsset(result.assets[0]);
}

/**
 * Pick up to `limit` photos or videos from the library.
 *
 * Drafts are built one at a time rather than in parallel: image optimization holds a full
 * bitmap in memory, and eight at once is how an older phone runs out of it mid-selection.
 * A clip the API would refuse is dropped here with its reason, so one bad pick in a
 * multi-selection does not discard the good ones.
 */
export async function pickMediaDraftsFromLibrary(
  limit: number,
): Promise<{ drafts: MediaDraft[]; rejected: string[] }> {
  if (limit <= 0) return { drafts: [], rejected: [] };
  await requestMediaPermission('library');
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images', 'videos'],
    quality: 1,
    videoMaxDuration: MAX_VIDEO_SECONDS,
    allowsMultipleSelection: true,
    selectionLimit: Math.min(limit, MAX_TRIP_MEDIA),
    orderedSelection: true,
  });
  if (result.canceled) return { drafts: [], rejected: [] };
  const drafts: MediaDraft[] = [];
  const rejected: string[] = [];
  for (const asset of result.assets.slice(0, limit)) {
    try {
      drafts.push(await toDraft(asset));
    } catch (error) {
      rejected.push(error instanceof Error ? error.message : 'That item could not be added.');
    }
  }
  return { drafts, rejected };
}

/** Record a clip with the camera, bounded to the length the API will accept. */
export async function recordVideoDraft(): Promise<MediaDraft | null> {
  await requestMediaPermission('camera');
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['videos'],
    videoMaxDuration: MAX_VIDEO_SECONDS,
    videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
  });
  if (result.canceled || !result.assets[0]) return null;
  return toVideoDraft(result.assets[0]);
}

/** A profile picture or cover image, cropped and downscaled and ready to upload. */
export interface ProfileImageDraft {
  id: string;
  uri: string;
  mimeType: string;
  fileName: string;
  width: number;
  height: number;
}

/**
 * Pick and prepare a profile picture or cover image.
 *
 * The crop is fixed to the shape the slot draws -- a square for the picture, 16:9 for the
 * cover -- so the member frames the image themselves rather than discovering afterwards
 * that the header cut their face in half. The system cropper does that framing; this only
 * bounds what leaves the device.
 */
export async function pickProfileImageDraft(
  kind: ProfileImageKind,
  source: 'camera' | 'library',
): Promise<ProfileImageDraft | null> {
  await requestMediaPermission(source);
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 1,
    allowsEditing: true,
    aspect: PROFILE_IMAGE_ASPECT[kind],
  };
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync({ ...options, selectionLimit: 1 });
  if (result.canceled || !result.assets[0]) return null;

  const asset = result.assets[0];
  const context = ImageManipulator.manipulate(asset.uri);
  const limit = PROFILE_IMAGE_DIMENSION[kind];
  if (Math.max(asset.width, asset.height) > limit) {
    if (asset.width >= asset.height) context.resize({ width: limit, height: null });
    else context.resize({ width: null, height: limit });
  }
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG });
  const id = randomUUID();
  return {
    id,
    uri: saved.uri,
    mimeType: 'image/jpeg',
    fileName: `${id}.jpg`,
    width: saved.width,
    height: saved.height,
  };
}

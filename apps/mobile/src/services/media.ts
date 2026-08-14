import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import type { PhotoRecord } from '@/types/models';
import { authorizedFetch } from './api';

const photosDirectory = new Directory(Paths.document, 'journal-photos');

export interface PhotoDraft {
  uri: string;
  mimeType: string;
  fileName?: string | null;
  byteSize?: number | null;
}

const mimeTypesByExtension: Record<string, string> = {
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.jpe': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.webp': 'image/webp',
};

const extensionsByMimeType: Record<string, string> = {
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/tiff': '.tiff',
  'image/webp': '.webp',
};

function imageExtension(value: string | null | undefined): string | null {
  if (!value) return null;

  const path = value.split(/[?#]/, 1)[0];
  const match = path?.match(/\.([a-z0-9]{1,10})$/i);
  if (!match?.[1]) return null;

  const extension = `.${match[1].toLowerCase()}`;
  return extension in mimeTypesByExtension ? extension : null;
}

function normalizeMimeType(mimeType: string | null | undefined): string | null {
  const normalized = mimeType?.split(';', 1)[0]?.trim().toLowerCase();
  return normalized?.startsWith('image/') ? normalized : null;
}

function draftFromAsset(asset: ImagePicker.ImagePickerAsset): PhotoDraft {
  const extension = imageExtension(asset.uri) ?? imageExtension(asset.fileName);
  return {
    uri: asset.uri,
    mimeType: normalizeMimeType(asset.mimeType) ?? (extension ? mimeTypesByExtension[extension] : null) ?? 'image/jpeg',
    fileName: asset.fileName ?? null,
    byteSize: asset.fileSize ?? null,
  };
}

function extensionForDraft(draft: PhotoDraft): string {
  return imageExtension(draft.uri)
    ?? imageExtension(draft.fileName)
    ?? extensionsByMimeType[normalizeMimeType(draft.mimeType) ?? '']
    ?? '.jpg';
}

async function requestPhotoPermission(source: 'camera' | 'library'): Promise<void> {
  const permission = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error('Photo permission was not granted');
}

export async function pickPhotoDraft(source: 'camera' | 'library'): Promise<PhotoDraft | null> {
  await requestPhotoPermission(source);
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, selectionLimit: 1 });
  if (result.canceled || !result.assets[0]) return null;
  return draftFromAsset(result.assets[0]);
}

export async function pickPhotoDraftsFromLibrary(): Promise<PhotoDraft[]> {
  await requestPhotoPermission('library');
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.8,
    allowsMultipleSelection: true,
    selectionLimit: 0,
    orderedSelection: true,
  });
  if (result.canceled) return [];
  return result.assets.map(draftFromAsset);
}

export async function persistPhotoDraft(draft: PhotoDraft, tripId: string): Promise<PhotoRecord> {
  if (!photosDirectory.exists) photosDirectory.create({ intermediates: true, idempotent: true });
  const id = randomUUID();
  const source = new File(draft.uri);
  const extension = extensionForDraft(draft);
  const destination = new File(photosDirectory, `${id}${extension}`);
  await source.copy(destination);
  return {
    id, tripId, catchId: null, localUri: destination.uri,
    mimeType: normalizeMimeType(draft.mimeType) ?? mimeTypesByExtension[extension] ?? 'image/jpeg',
    byteSize: destination.size, remoteKey: null,
    uploadStatus: 'pending', createdAt: new Date().toISOString(), version: 1,
  };
}

export async function choosePhoto(tripId: string, source: 'camera' | 'library'): Promise<PhotoRecord | null> {
  const draft = await pickPhotoDraft(source);
  return draft ? persistPhotoDraft(draft, tripId) : null;
}

export async function cacheRemotePhoto(photo: PhotoRecord): Promise<string | null> {
  if (photo.localUri) return photo.localUri;
  if (!photosDirectory.exists) photosDirectory.create({ intermediates: true, idempotent: true });
  const destination = new File(photosDirectory, `${photo.id}.jpg`);
  try {
    const response = await authorizedFetch(`/api/v1/photos/${photo.id}/content`);
    if (!response.ok) return null;
    destination.write(new Uint8Array(await response.arrayBuffer()));
    return destination.uri;
  } catch { return null; }
}

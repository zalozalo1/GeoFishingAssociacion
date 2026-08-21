import { randomUUID } from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

const MAX_IMAGE_DIMENSION = 1920;
const JPEG_QUALITY = 0.82;

export const MAX_TRIP_PHOTOS = 8;

export interface PhotoDraft {
  id: string;
  uri: string;
  originalUri: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  capturedAt: string;
}

async function requestPhotoPermission(source: 'camera' | 'library'): Promise<void> {
  const permission = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error('Photo permission was not granted');
}

async function optimizeAsset(asset: ImagePicker.ImagePickerAsset): Promise<PhotoDraft> {
  const context = ImageManipulator.manipulate(asset.uri);
  const largestDimension = Math.max(asset.width, asset.height);
  if (largestDimension > MAX_IMAGE_DIMENSION) {
    if (asset.width >= asset.height) context.resize({ width: MAX_IMAGE_DIMENSION, height: null });
    else context.resize({ width: null, height: MAX_IMAGE_DIMENSION });
  }
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({ compress: JPEG_QUALITY, format: SaveFormat.JPEG });
  return {
    id: randomUUID(),
    uri: result.uri,
    originalUri: asset.uri,
    mimeType: 'image/jpeg',
    width: result.width,
    height: result.height,
    capturedAt: new Date().toISOString(),
  };
}

export async function pickPhotoDraft(source: 'camera' | 'library'): Promise<PhotoDraft | null> {
  await requestPhotoPermission(source);
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, selectionLimit: 1 });
  if (result.canceled || !result.assets[0]) return null;
  return optimizeAsset(result.assets[0]);
}

export async function pickPhotoDraftsFromLibrary(limit: number): Promise<PhotoDraft[]> {
  if (limit <= 0) return [];
  await requestPhotoPermission('library');
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
    allowsMultipleSelection: true,
    selectionLimit: Math.min(limit, MAX_TRIP_PHOTOS),
    orderedSelection: true,
  });
  if (result.canceled) return [];
  const drafts: PhotoDraft[] = [];
  for (const asset of result.assets.slice(0, limit)) drafts.push(await optimizeAsset(asset));
  return drafts;
}

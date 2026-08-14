import * as SecureStore from 'expo-secure-store';

import type { User } from '@/types/models';

const ACCESS_TOKEN = 'auth.access_token';
const REFRESH_TOKEN = 'auth.refresh_token';
const CACHED_USER = 'auth.cached_user';
const DEVICE_ID = 'sync.device_id';

export async function getAccessToken(): Promise<string | null> {
  return SecureStore.getItemAsync(ACCESS_TOKEN);
}

export async function getRefreshToken(): Promise<string | null> {
  return SecureStore.getItemAsync(REFRESH_TOKEN);
}

export async function saveSession(accessToken: string, refreshToken: string, user: User): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN, accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN, refreshToken),
    SecureStore.setItemAsync(CACHED_USER, JSON.stringify(user)),
  ]);
}

export async function saveCachedUser(user: User): Promise<void> {
  await SecureStore.setItemAsync(CACHED_USER, JSON.stringify(user));
}

export async function getCachedUser(): Promise<User | null> {
  const value = await SecureStore.getItemAsync(CACHED_USER);
  if (!value) return null;
  try { return JSON.parse(value) as User; } catch { return null; }
}

export async function clearSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN),
    SecureStore.deleteItemAsync(REFRESH_TOKEN),
    SecureStore.deleteItemAsync(CACHED_USER),
  ]);
}

export async function getOrCreateDeviceId(createId: () => string): Promise<string> {
  const existing = await SecureStore.getItemAsync(DEVICE_ID);
  if (existing) return existing;
  const id = createId();
  await SecureStore.setItemAsync(DEVICE_ID, id);
  return id;
}

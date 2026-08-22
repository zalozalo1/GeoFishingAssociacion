import * as SecureStore from 'expo-secure-store';

import type { User } from '@/types/models';

import {
  createSerialExecutor,
  createSessionGenerationController,
  persistThenCommit,
} from './session-coordinator';
import { createSessionIdentityTracker } from './session-identity';

const SESSION_SNAPSHOT = 'auth.session.v1';
// These pre-release keys are never read; clearing them prevents old development builds leaving credentials behind.
const LEGACY_ACCESS_TOKEN = 'auth.access_token';
const LEGACY_REFRESH_TOKEN = 'auth.refresh_token';
const LEGACY_CACHED_USER = 'auth.cached_user';

interface PersistedSessionV1 {
  version: 1;
  access_token: string | null;
  refresh_token: string | null;
  cached_user: User | null;
}

const secureStore = createSerialExecutor();
const sessionGeneration = createSessionGenerationController();
let sessionCache: PersistedSessionV1 | undefined;
const tokenListeners = new Set<() => void>();
const sessionListeners = new Set<(userId: string | null) => void>();
const sessionIdentity = createSessionIdentityTracker((userId) => {
  sessionListeners.forEach((listener) => listener(userId));
});

export interface TokenSnapshot {
  generation: number;
  accessToken: string | null;
  refreshToken: string | null;
}

export interface StoredAuthSnapshot extends TokenSnapshot {
  cachedUser: User | null;
}

export interface LocalSessionInvalidation {
  generation: number;
  refreshToken: string | null;
  storageCleared: Promise<void>;
}

function emptySession(): PersistedSessionV1 {
  return { version: 1, access_token: null, refresh_token: null, cached_user: null };
}

function isUser(value: unknown): value is User {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string'
    && typeof item.name === 'string'
    && typeof item.email === 'string'
    && (item.status === 'pending' || item.status === 'active'
      || item.status === 'rejected' || item.status === 'suspended')
    && (item.role === 'user' || item.role === 'admin');
}

function parseSession(value: string | null): PersistedSessionV1 {
  if (!value) return emptySession();
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    if (parsed.version !== 1) return emptySession();
    const accessToken = typeof parsed.access_token === 'string' ? parsed.access_token : null;
    const refreshToken = typeof parsed.refresh_token === 'string' ? parsed.refresh_token : null;
    const hasCompleteTokenPair = Boolean(accessToken && refreshToken);
    return {
      version: 1,
      access_token: hasCompleteTokenPair ? accessToken : null,
      refresh_token: hasCompleteTokenPair ? refreshToken : null,
      // Sessions written before email verification existed have no flag; treat the
      // absent value as unverified rather than letting `undefined` reach the router.
      cached_user: isUser(parsed.cached_user)
        ? { ...parsed.cached_user, emailVerified: parsed.cached_user.emailVerified === true }
        : null,
    };
  } catch {
    return emptySession();
  }
}

function notifyTokenListeners(): void {
  tokenListeners.forEach((listener) => listener());
}

async function readStoredSession(): Promise<PersistedSessionV1> {
  return parseSession(await SecureStore.getItemAsync(SESSION_SNAPSHOT));
}

async function writeStoredSession(session: PersistedSessionV1): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await SecureStore.setItemAsync(SESSION_SNAPSHOT, JSON.stringify(session));
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function deleteLegacySession(): Promise<void> {
  await Promise.allSettled([
    SecureStore.deleteItemAsync(LEGACY_ACCESS_TOKEN),
    SecureStore.deleteItemAsync(LEGACY_REFRESH_TOKEN),
    SecureStore.deleteItemAsync(LEGACY_CACHED_USER),
  ]);
}

async function writeLoggedOutTombstone(): Promise<void> {
  await writeStoredSession(emptySession());
  await deleteLegacySession();
}

function clearSessionMemory(): void {
  sessionCache = emptySession();
  notifyTokenListeners();
  sessionIdentity.update(null);
}

async function failClosedAfterAccountWrite(error: unknown, generation: number): Promise<never> {
  assertSessionGeneration(generation);
  clearSessionMemory();
  try { await writeLoggedOutTombstone(); } catch { /* The original storage failure is surfaced to the caller. */ }
  throw error;
}

export function subscribeToAccessToken(listener: () => void): () => void {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
}

export function getAccessTokenSnapshot(): string | null {
  return sessionCache?.access_token ?? null;
}

export function subscribeToSessionIdentity(listener: (userId: string | null) => void): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

export function getSessionGeneration(): number {
  return sessionGeneration.current();
}

export function beginSessionTransition(): number {
  return sessionGeneration.advance();
}

export function assertSessionGeneration(generation: number): void {
  sessionGeneration.assertCurrent(generation);
}

export function recordAuthenticatedUser(userId: string, generation = getSessionGeneration()): void {
  sessionGeneration.commit(generation, () => sessionIdentity.update(userId));
}

export async function getStoredAuthSnapshot(generation = getSessionGeneration()): Promise<StoredAuthSnapshot> {
  return secureStore.run(async () => {
    assertSessionGeneration(generation);
    const stored = sessionCache ?? await readStoredSession();
    assertSessionGeneration(generation);
    sessionCache = stored;
    if (stored.cached_user) sessionIdentity.prime(stored.cached_user.id);
    return {
      generation,
      accessToken: stored.access_token,
      refreshToken: stored.refresh_token,
      cachedUser: stored.cached_user,
    };
  });
}

export async function getTokenSnapshot(generation = getSessionGeneration()): Promise<TokenSnapshot> {
  const stored = await getStoredAuthSnapshot(generation);
  return { generation: stored.generation, accessToken: stored.accessToken, refreshToken: stored.refreshToken };
}

export async function getAccessToken(generation = getSessionGeneration()): Promise<string | null> {
  return (await getTokenSnapshot(generation)).accessToken;
}

export async function getRefreshToken(generation = getSessionGeneration()): Promise<string | null> {
  return (await getTokenSnapshot(generation)).refreshToken;
}

export async function getCachedUser(generation = getSessionGeneration()): Promise<User | null> {
  return (await getStoredAuthSnapshot(generation)).cachedUser;
}

export async function saveSession(accessToken: string, refreshToken: string, user: User,
  generation = getSessionGeneration()): Promise<void> {
  return secureStore.run(async () => {
    assertSessionGeneration(generation);
    const next: PersistedSessionV1 = {
      version: 1,
      access_token: accessToken,
      refresh_token: refreshToken,
      cached_user: user,
    };
    try {
      await persistThenCommit(
        () => writeStoredSession(next),
        () => {
          assertSessionGeneration(generation);
          sessionCache = next;
          notifyTokenListeners();
          sessionIdentity.update(user.id);
        },
        writeLoggedOutTombstone,
      );
    } catch (error) {
      await failClosedAfterAccountWrite(error, generation);
    }
  });
}

export async function saveCachedUser(user: User, generation = getSessionGeneration()): Promise<void> {
  return secureStore.run(async () => {
    assertSessionGeneration(generation);
    const current = sessionCache ?? await readStoredSession();
    assertSessionGeneration(generation);
    const next: PersistedSessionV1 = { ...current, cached_user: user };
    await persistThenCommit(
      () => writeStoredSession(next),
      () => {
        assertSessionGeneration(generation);
        sessionCache = next;
      },
      writeLoggedOutTombstone,
    );
  });
}

export async function savePendingUser(user: User, generation = getSessionGeneration()): Promise<void> {
  return secureStore.run(async () => {
    assertSessionGeneration(generation);
    const next: PersistedSessionV1 = { ...emptySession(), cached_user: user };
    try {
      await persistThenCommit(
        () => writeStoredSession(next),
        () => {
          assertSessionGeneration(generation);
          sessionCache = next;
          notifyTokenListeners();
          sessionIdentity.update(null);
        },
        writeLoggedOutTombstone,
      );
    } catch (error) {
      await failClosedAfterAccountWrite(error, generation);
    }
  });
}

export function invalidateLocalSession(generation = getSessionGeneration()): LocalSessionInvalidation {
  assertSessionGeneration(generation);
  const refreshToken = sessionCache?.refresh_token ?? null;
  const nextGeneration = sessionGeneration.advance();
  clearSessionMemory();
  return {
    generation: nextGeneration,
    refreshToken,
    storageCleared: secureStore.run(writeLoggedOutTombstone),
  };
}

export async function clearSession(generation = getSessionGeneration()): Promise<number> {
  const invalidation = invalidateLocalSession(generation);
  await invalidation.storageCleared;
  return invalidation.generation;
}

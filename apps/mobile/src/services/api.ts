import Constants from 'expo-constants';

import type { User } from '@/types/models';

import { resolveApiUrl, responseErrorMessage } from './api-config';
import { mapProfileImageDto } from './profile-contract';
import { requireSuccessfulRefresh, type RefreshOutcome } from './refresh-outcome';
import {
  assertSessionGeneration,
  getSessionGeneration,
  getTokenSnapshot,
  saveSession,
} from './token-storage';
import { ApiError } from './api-error';

export { ApiError } from './api-error';

const API_URL = resolveApiUrl(
  process.env.EXPO_PUBLIC_API_URL,
  Constants.expoConfig?.hostUri ?? Constants.linkingUri,
);
const DEFAULT_TIMEOUT_MS = 20_000;
const LOGOUT_TIMEOUT_MS = 5_000;
const PHOTO_TIMEOUT_MS = 120_000;

const developmentBuild = typeof __DEV__ === 'boolean' ? __DEV__ : process.env.NODE_ENV !== 'production';
if (!developmentBuild && !API_URL.startsWith('https://')) {
  throw new Error('Production builds require an HTTPS EXPO_PUBLIC_API_URL');
}

function stampApiError(error: unknown, generation: number): void {
  if (error instanceof ApiError) error.sessionGeneration = generation;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  let body: unknown = null;
  let parsed = false;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
      parsed = true;
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    const message = typeof body === 'string'
      ? body.slice(0, 500) || response.statusText || 'Request failed'
      : responseErrorMessage(body);
    throw new ApiError(response.status, message, body);
  }
  if (text && !parsed) throw new ApiError(response.status, 'The server returned an unreadable response', body);
  return body as T;
}

async function fetchApi(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const upstreamSignal = init.signal;
  let timedOut = false;
  const abortFromUpstream = () => controller.abort();
  if (upstreamSignal?.aborted) controller.abort();
  else upstreamSignal?.addEventListener('abort', abortFromUpstream, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    return await fetch(`${API_URL}${path}`, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) {
      throw new ApiError(0, `The server did not respond within ${Math.round(timeoutMs / 1000)} seconds. Please try again.`);
    }
    if (!upstreamSignal?.aborted && error instanceof TypeError) {
      throw new ApiError(0, 'Cannot reach GeoFishing. Check your connection and try again.', error);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    upstreamSignal?.removeEventListener('abort', abortFromUpstream);
  }
}

interface RefreshInFlight {
  generation: number;
  promise: Promise<RefreshOutcome>;
}

let refreshInFlight: RefreshInFlight | null = null;

async function refreshAccessToken(generation: number, refreshToken: string): Promise<RefreshOutcome> {
  try {
    const response = await fetchApi('/api/v1/auth/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    }, DEFAULT_TIMEOUT_MS);
    assertSessionGeneration(generation);
    const data = await parseResponse<AuthResponse>(response);
    assertSessionGeneration(generation);
    await saveSession(data.access_token, data.refresh_token, mapUser(data.user), generation);
    assertSessionGeneration(generation);
    return { kind: 'refreshed' };
  } catch (error) {
    try { assertSessionGeneration(generation); } catch (cancelled) {
      return { kind: 'failed', error: cancelled };
    }
    stampApiError(error, generation);
    return { kind: 'failed', error };
  }
}

function refreshFor(generation: number, refreshToken: string): Promise<RefreshOutcome> {
  if (refreshInFlight?.generation === generation) return refreshInFlight.promise;
  const entry: RefreshInFlight = {
    generation,
    promise: refreshAccessToken(generation, refreshToken),
  };
  refreshInFlight = entry;
  void entry.promise.finally(() => {
    if (refreshInFlight === entry) refreshInFlight = null;
  });
  return entry.promise;
}

async function authorizedFetchAtGeneration(path: string, init: RequestInit, retry: boolean,
  timeoutMs: number, generation: number): Promise<Response> {
  const tokens = await getTokenSnapshot(generation);
  const headers = new Headers(init.headers);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (tokens.accessToken) headers.set('Authorization', `Bearer ${tokens.accessToken}`);
  const response = await fetchApi(path, { ...init, headers }, timeoutMs);
  assertSessionGeneration(generation);
  if (response.status === 401 && retry && tokens.refreshToken) {
    if (requireSuccessfulRefresh(await refreshFor(generation, tokens.refreshToken))) {
      assertSessionGeneration(generation);
      return authorizedFetchAtGeneration(path, init, false, timeoutMs, generation);
    }
  }
  return response;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, retry = true,
  timeoutMs = DEFAULT_TIMEOUT_MS, generation = getSessionGeneration()): Promise<T> {
  try {
    const response = await authorizedFetchAtGeneration(path, init, retry, timeoutMs, generation);
    const body = await parseResponse<T>(response);
    assertSessionGeneration(generation);
    return body;
  } catch (error) {
    assertSessionGeneration(generation);
    stampApiError(error, generation);
    throw error;
  }
}

export async function authorizedFetch(path: string, init: RequestInit = {}, retry = true,
  timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const generation = getSessionGeneration();
  try {
    return await authorizedFetchAtGeneration(path, init, retry, timeoutMs, generation);
  } catch (error) {
    assertSessionGeneration(generation);
    stampApiError(error, generation);
    throw error;
  }
}

async function publicApiFetch<T>(path: string, init: RequestInit, generation: number): Promise<T> {
  try {
    const response = await fetchApi(path, init, DEFAULT_TIMEOUT_MS);
    assertSessionGeneration(generation);
    const body = await parseResponse<T>(response);
    assertSessionGeneration(generation);
    return body;
  } catch (error) {
    assertSessionGeneration(generation);
    stampApiError(error, generation);
    throw error;
  }
}

export function apiUrl(path: string): string {
  return `${API_URL}${path}`;
}

export interface ApiUser {
  id: string; name: string; email: string; status: User['status']; role?: User['role'];
  email_verified?: boolean;
  bio?: string | null;
  avatar_media_id?: string | null;
  avatar_updated_at?: string | null;
  cover_media_id?: string | null;
  cover_updated_at?: string | null;
}

interface AuthResponse {
  access_token: string;
  refresh_token: string;
  user: ApiUser;
}

interface RegistrationResponse {
  email: string;
  verification_email_sent?: boolean;
}

export interface RegistrationResult {
  email: string;
  verificationEmailSent: boolean;
}

export const mapUser = (user: ApiUser): User => ({
  id: user.id,
  name: user.name,
  email: user.email,
  status: user.status,
  role: user.role ?? 'user',
  emailVerified: user.email_verified ?? false,
  bio: user.bio ?? '',
  avatar: mapProfileImageDto(user.avatar_media_id, user.avatar_updated_at),
  cover: mapProfileImageDto(user.cover_media_id, user.cover_updated_at),
});

// Registration creates no account, so there is nothing to cache: the address waits
// server-side until the code proves it.
export async function register(input: { name: string; email: string; password: string; terms_accepted: true },
  generation: number): Promise<RegistrationResult> {
  const data = await publicApiFetch<RegistrationResponse>('/api/v1/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }, generation);
  assertSessionGeneration(generation);
  return {
    email: data.email ?? input.email,
    verificationEmailSent: data.verification_email_sent ?? false,
  };
}

export async function verifyEmail(email: string, code: string, generation: number): Promise<string> {
  const data = await publicApiFetch<{ email?: string }>('/api/v1/auth/verify-email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  }, generation);
  assertSessionGeneration(generation);
  // The account now exists but is unapproved and has no tokens, so there is still no
  // session to store. It is reachable by signing in once an administrator approves it.
  return data.email ?? email;
}

export async function resendVerification(email: string, generation: number): Promise<string> {
  const data = await publicApiFetch<{ message?: string }>('/api/v1/auth/resend-verification', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  }, generation);
  return data.message ?? 'If that address has an account awaiting confirmation, a new code is on its way.';
}

export async function requestPasswordReset(email: string, generation: number): Promise<string> {
  const data = await publicApiFetch<{ message?: string }>('/api/v1/auth/request-password-reset', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  }, generation);
  return data.message ?? 'If an account exists for that address, a password reset code is on its way.';
}

export async function resetPassword(
  email: string,
  code: string,
  newPassword: string,
  generation: number,
): Promise<string> {
  const data = await publicApiFetch<{ message?: string }>('/api/v1/auth/reset-password', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code, new_password: newPassword }),
  }, generation);
  return data.message ?? 'Your password has been updated. Sign in with your new password.';
}

export async function login(email: string, password: string, generation: number): Promise<User> {
  const data = await publicApiFetch<AuthResponse>('/api/v1/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
  }, generation);
  const user = mapUser(data.user);
  await saveSession(data.access_token, data.refresh_token, user, generation);
  assertSessionGeneration(generation);
  return user;
}

export async function getMe(generation = getSessionGeneration()): Promise<User> {
  return mapUser(await apiFetch<ApiUser>('/api/v1/auth/me', {}, true, DEFAULT_TIMEOUT_MS, generation));
}

export async function revokeRefreshToken(
  refreshToken: string,
  deviceId: string | null = null,
): Promise<void> {
  const response = await fetchApi('/api/v1/auth/logout', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken, device_id: deviceId }),
  }, LOGOUT_TIMEOUT_MS);
  await parseResponse(response);
}

/**
 * Refresh the access token now, joining whatever refresh is already in flight.
 *
 * `apiFetch` refreshes on its own when a request comes back 401, which covers everything
 * that goes through it. Two things do not: an image handed straight to the image loader
 * with a bearer header, and an upload whose body cannot be replayed by the generic retry.
 * Both need to ask for a fresh token explicitly, and both must share the single-flight so
 * that a screenful of stale images produces one refresh rather than a dozen.
 *
 * Returns whether a usable token is now in place; it never throws, because every caller is
 * recovering from a failure it has already decided how to handle.
 */
export async function refreshAccessTokenNow(): Promise<boolean> {
  try {
    const generation = getSessionGeneration();
    const tokens = await getTokenSnapshot(generation);
    if (!tokens.refreshToken) return false;
    return requireSuccessfulRefresh(await refreshFor(generation, tokens.refreshToken));
  } catch {
    return false;
  }
}

/**
 * Upload one multipart form, rebuilding it if the attempt has to be repeated.
 *
 * The generic retry in `authorizedFetchAtGeneration` cannot be used here. It re-sends the
 * same `init`, and a `FormData` that has already been handed to `fetch` is a consumed
 * body: replaying it is undefined by the fetch specification, and an upload is exactly the
 * request most likely to need a retry, because a 120-second window is long enough for a
 * 15-minute access token to expire underneath it. Taking a factory instead means the
 * second attempt sends a body that was never sent.
 */
export async function uploadApiForm<T>(path: string, buildForm: () => FormData): Promise<T> {
  const send = () => apiFetch<T>(path, { method: 'PUT', body: buildForm() }, false, PHOTO_TIMEOUT_MS);
  try {
    return await send();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    if (!await refreshAccessTokenNow()) throw error;
    return send();
  }
}

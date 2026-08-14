import Constants from 'expo-constants';

import { getAccessToken, getRefreshToken, saveSession } from './token-storage';
import type { User } from '@/types/models';
import type { SyncRequest, SyncResponse } from '@/types/sync';
import { requireSuccessfulRefresh, type RefreshOutcome } from './refresh-outcome';
import { resolveApiUrl, responseErrorMessage } from './api-config';

const API_URL = resolveApiUrl(
  process.env.EXPO_PUBLIC_API_URL,
  Constants.expoConfig?.hostUri ?? Constants.linkingUri,
);
const DEFAULT_TIMEOUT_MS = 20_000;
const PHOTO_TIMEOUT_MS = 120_000;

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  const body = text ? JSON.parse(text) as unknown : null;
  if (!response.ok) {
    throw new ApiError(response.status, responseErrorMessage(body), body);
  }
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
      throw new ApiError(0, `The server did not respond within ${Math.round(timeoutMs / 1000)} seconds. Check that Docker and the API are running.`);
    }
    if (!upstreamSignal?.aborted && error instanceof TypeError) {
      throw new ApiError(0, `Cannot reach the API at ${API_URL}. Check Wi-Fi and Docker.`, error);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    upstreamSignal?.removeEventListener('abort', abortFromUpstream);
  }
}

let refreshInFlight: Promise<RefreshOutcome> | null = null;

async function refreshAccessToken(): Promise<RefreshOutcome> {
  const refreshToken = await getRefreshToken();
  if (!refreshToken) return { kind: 'failed', error: new ApiError(401, 'Session expired') };
  try {
    const response = await fetchApi('/api/v1/auth/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    }, DEFAULT_TIMEOUT_MS);
    const data = await parseResponse<AuthResponse>(response);
    await saveSession(data.access_token, data.refresh_token, mapUser(data.user));
    return { kind: 'refreshed' };
  } catch (error) {
    // Preserve the refresh endpoint's real failure. In particular, an authoritative 403 must
    // transition the user out of protected routes, while network/5xx errors retain offline access.
    return { kind: 'failed', error };
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, retry = true,
  timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  return parseResponse<T>(await authorizedFetch(path, init, retry, timeoutMs));
}

export async function authorizedFetch(path: string, init: RequestInit = {}, retry = true,
  timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const token = await getAccessToken();
  const headers = new Headers(init.headers);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetchApi(path, { ...init, headers }, timeoutMs);
  if (response.status === 401 && retry && await getRefreshToken()) {
    refreshInFlight ??= refreshAccessToken().finally(() => { refreshInFlight = null; });
    if (requireSuccessfulRefresh(await refreshInFlight)) return authorizedFetch(path, init, false, timeoutMs);
  }
  return response;
}

interface ApiUser {
  id: string; name: string; email: string; status: User['status']; role?: User['role'];
}

interface AuthResponse {
  access_token: string;
  refresh_token: string;
  user: ApiUser;
}

const mapUser = (user: ApiUser): User => ({ ...user, role: user.role ?? 'user' });

export async function register(input: { name: string; email: string; password: string }): Promise<User> {
  const data = await apiFetch<{ user?: ApiUser } & ApiUser>('/api/v1/auth/register', {
    method: 'POST', body: JSON.stringify(input),
  });
  return mapUser(data.user ?? data);
}

export async function login(email: string, password: string): Promise<User> {
  const data = await apiFetch<AuthResponse>('/api/v1/auth/login', {
    method: 'POST', body: JSON.stringify({ email, password }),
  });
  const user = mapUser(data.user);
  await saveSession(data.access_token, data.refresh_token, user);
  return user;
}

export async function getMe(): Promise<User> {
  return mapUser(await apiFetch<ApiUser>('/api/v1/auth/me'));
}

export async function logoutRemote(): Promise<void> {
  const refreshToken = await getRefreshToken();
  if (!refreshToken) return;
  await apiFetch('/api/v1/auth/logout', { method: 'POST', body: JSON.stringify({ refresh_token: refreshToken }) });
}

export async function syncEnvelope(request: SyncRequest): Promise<SyncResponse> {
  return apiFetch<SyncResponse>('/api/v1/sync', {
    method: 'POST', body: JSON.stringify(request),
  });
}

export async function uploadPhotoContent(photo: { id: string; localUri: string; mimeType: string }): Promise<void> {
  const form = new FormData();
  const extension = photo.mimeType === 'image/png' ? 'png' : photo.mimeType === 'image/webp' ? 'webp'
    : photo.mimeType === 'image/heic' ? 'heic' : 'jpg';
  form.append('file', { uri: photo.localUri, name: `${photo.id}.${extension}`, type: photo.mimeType } as unknown as Blob);
  await apiFetch(`/api/v1/photos/${photo.id}/content`, {
    method: 'PUT', body: form,
  }, true, PHOTO_TIMEOUT_MS);
}

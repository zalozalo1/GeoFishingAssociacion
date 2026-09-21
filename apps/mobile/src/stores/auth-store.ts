import { Image } from 'expo-image';
import { clearVideoCacheAsync } from 'expo-video';
import { create } from 'zustand';

import * as api from '@/services/api';
import {
  getCurrentChatPushDeviceId,
  unregisterCurrentChatPushDevice,
} from '@/services/chat-notifications';
import { clearChatAttachmentDownloadCache } from '@/services/chat-media-cache';
import * as profileApi from '@/services/profile-api';
import type { ProfileImageDraft } from '@/services/media';
import { completeBestEffortLogout, isSessionCancelled } from '@/services/session-coordinator';
import {
  assertSessionGeneration,
  beginSessionTransition,
  getSessionGeneration,
  getStoredAuthSnapshot,
  invalidateLocalSession,
  recordAuthenticatedUser,
  saveCachedUser,
} from '@/services/token-storage';
import type { ProfileImageKind, User } from '@/types/models';

interface AuthState {
  user: User | null;
  ready: boolean;
  busy: boolean;
  error: string | null;
  verificationError: string | null;
  bootstrap: () => Promise<void>;
  retryVerification: () => Promise<void>;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string, termsAccepted: boolean) => Promise<api.RegistrationResult>;
  verifyEmail: (email: string, code: string) => Promise<string>;
  resendVerification: (email: string) => Promise<string>;
  requestPasswordReset: (email: string) => Promise<string>;
  resetPassword: (email: string, code: string, newPassword: string) => Promise<string>;
  refreshProfile: () => Promise<void>;
  saveProfile: (edit: profileApi.ProfileEdit) => Promise<void>;
  saveProfileImage: (kind: ProfileImageKind, draft: ProfileImageDraft) => Promise<void>;
  removeProfileImage: (kind: ProfileImageKind) => Promise<void>;
  deleteAccount: (currentPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

function clearPrivateMediaCaches(): Promise<unknown[]> {
  return Promise.all([
    Image.clearMemoryCache().catch(() => false),
    Image.clearDiskCache().catch(() => false),
    clearVideoCacheAsync().catch(() => undefined),
    Promise.resolve().then(clearChatAttachmentDownloadCache),
  ]);
}

function beginPrivateSessionClear(expectedGeneration: number) {
  const invalidation = invalidateLocalSession(expectedGeneration);
  return {
    ...invalidation,
    cleanup: Promise.all([invalidation.storageCleared, clearPrivateMediaCaches()]).then(() => undefined),
  };
}

export async function handleAuthoritativeForbidden(message: string,
  expectedGeneration = getSessionGeneration(), fallbackUser: User | null = null): Promise<void> {
  const current = useAuthStore.getState().user ?? fallbackUser;
  const status: User['status'] = /suspend/i.test(message) ? 'suspended'
    : /reject/i.test(message) ? 'rejected' : 'pending';
  let clearing: ReturnType<typeof beginPrivateSessionClear>;
  try { clearing = beginPrivateSessionClear(expectedGeneration); } catch (error) {
    if (isSessionCancelled(error)) return;
    throw error;
  }
  const restrictedUser = current ? { ...current, status } : null;
  useAuthStore.setState({ user: restrictedUser, error: message, verificationError: null,
    ready: true, busy: false });
  try {
    await clearing.cleanup;
    if (restrictedUser) await saveCachedUser(restrictedUser, clearing.generation);
  } catch (error) {
    if (!isSessionCancelled(error)) throw error;
  }
}

export async function handleAuthoritativeUnauthorized(message = 'Session expired',
  expectedGeneration = getSessionGeneration()): Promise<void> {
  let clearing: ReturnType<typeof beginPrivateSessionClear>;
  try { clearing = beginPrivateSessionClear(expectedGeneration); } catch (error) {
    if (isSessionCancelled(error)) return;
    throw error;
  }
  useAuthStore.setState({ user: null, error: message, verificationError: null,
    ready: true, busy: false });
  try { await clearing.cleanup; } catch (error) {
    if (!isSessionCancelled(error)) throw error;
  }
}

/**
 * Run one profile write and adopt the account it returns.
 *
 * Every profile endpoint answers with the whole updated account, so there is no separate
 * refresh to race: the response *is* the new truth, and writing it to secure storage in
 * the same step keeps the next cold start showing what was just saved. A revoked or
 * suspended session is handled exactly as it is on `refreshProfile`, because a member
 * whose account changed underneath them must not be left editing a stale one.
 */
async function writeProfile(
  set: (partial: Partial<AuthState>) => void,
  write: () => Promise<User>,
  fallbackMessage: string,
): Promise<void> {
  const generation = getSessionGeneration();
  set({ busy: true, error: null });
  try {
    const user = await write();
    await saveCachedUser(user, generation);
    assertSessionGeneration(generation);
    set({ user, busy: false, error: null });
  } catch (error) {
    if (isSessionCancelled(error)) return;
    if (error instanceof api.ApiError && error.status === 403) {
      await handleAuthoritativeForbidden(error.message, generation);
    } else if (error instanceof api.ApiError && error.status === 401) {
      await handleAuthoritativeUnauthorized(error.message, generation);
    } else {
      assertSessionGeneration(generation);
      set({ busy: false, error: error instanceof Error ? error.message : fallbackMessage });
      throw error;
    }
  }
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null, ready: false, busy: false, error: null, verificationError: null,
  bootstrap: async () => {
    const generation = getSessionGeneration();
    try {
      const { cachedUser: cached, accessToken: token } = await getStoredAuthSnapshot(generation);
      if (!token) {
        assertSessionGeneration(generation);
        const pendingUser = cached && cached.status !== 'active' ? cached : null;
        set({ user: pendingUser, ready: true, verificationError: null });
        return;
      }
      // A valid token pair and active cached profile are enough to paint the journal.
      // Verify them immediately afterward, but do not hold every cold start behind a
      // network round trip (or the Worker's first request after an idle period).
      if (cached?.status === 'active') {
        recordAuthenticatedUser(cached.id, generation);
        assertSessionGeneration(generation);
        set({ user: cached, ready: true, verificationError: null, error: null });
      }
      try {
        const user = await api.getMe(generation);
        await saveCachedUser(user, generation);
        recordAuthenticatedUser(user.id, generation);
        assertSessionGeneration(generation);
        set({ user, ready: true, verificationError: null, error: null });
      } catch (error) {
        if (isSessionCancelled(error)) return;
        if (error instanceof api.ApiError && error.status === 403) {
          await handleAuthoritativeForbidden(error.message, generation, cached);
        } else if (error instanceof api.ApiError && error.status === 401) {
          await handleAuthoritativeUnauthorized(error.message, generation);
        } else {
          assertSessionGeneration(generation);
          set({ user: null, ready: true, verificationError: error instanceof Error
            ? error.message : 'Your session could not be verified' });
        }
      }
    } catch (error) {
      if (isSessionCancelled(error)) return;
      const message = error instanceof Error ? error.message : 'Unable to restore your session';
      assertSessionGeneration(generation);
      set({ user: null, ready: true, verificationError: message });
    }
  },
  retryVerification: async () => {
    const generation = getSessionGeneration();
    set({ busy: true });
    try {
      const user = await api.getMe(generation);
      await saveCachedUser(user, generation);
      recordAuthenticatedUser(user.id, generation);
      assertSessionGeneration(generation);
      set({ user, busy: false, error: null, verificationError: null });
    } catch (error) {
      if (isSessionCancelled(error)) return;
      if (error instanceof api.ApiError && error.status === 403) {
        await handleAuthoritativeForbidden(error.message, generation);
      } else if (error instanceof api.ApiError && error.status === 401) {
        await handleAuthoritativeUnauthorized(error.message, generation);
      } else {
        assertSessionGeneration(generation);
        set({ busy: false, verificationError: error instanceof Error
          ? error.message : 'Your session could not be verified' });
      }
    }
  },
  login: async (email, password) => {
    const generation = beginSessionTransition();
    set({ busy: true, error: null });
    try {
      const user = await api.login(email.trim().toLowerCase(), password, generation);
      assertSessionGeneration(generation);
      set({ user, busy: false, verificationError: null });
      return user;
    } catch (error) {
      if (isSessionCancelled(error)) throw error;
      const message = error instanceof Error ? error.message : 'Unable to sign in';
      set({ busy: false, error: message });
      throw error;
    }
  },
  register: async (name, email, password, termsAccepted) => {
    if (!termsAccepted) throw new Error('Accept the Privacy Policy and Terms of Use to register.');
    const generation = beginSessionTransition();
    set({ busy: true, error: null });
    try {
      const result = await api.register(
        { name: name.trim(), email: email.trim().toLowerCase(), password,
          terms_accepted: true },
        generation,
      );
      assertSessionGeneration(generation);
      // No account exists yet, so there is deliberately no user to hold here.
      set({ user: null, busy: false, verificationError: null });
      return result;
    } catch (error) {
      if (isSessionCancelled(error)) throw error;
      const message = error instanceof Error ? error.message : 'Unable to register';
      set({ busy: false, error: message });
      throw error;
    }
  },
  verifyEmail: async (email, code) => {
    const generation = getSessionGeneration();
    set({ busy: true, error: null });
    try {
      const confirmed = await api.verifyEmail(email.trim().toLowerCase(), code, generation);
      assertSessionGeneration(generation);
      // The account is created but unapproved and holds no tokens, so there is still
      // no session: it becomes reachable by signing in after an administrator approves.
      set({ user: null, busy: false, verificationError: null });
      return confirmed;
    } catch (error) {
      if (isSessionCancelled(error)) throw error;
      const message = error instanceof Error ? error.message : 'Unable to confirm this code';
      set({ busy: false, error: message });
      throw error;
    }
  },
  resendVerification: async (email) => {
    const generation = getSessionGeneration();
    set({ busy: true, error: null });
    try {
      const message = await api.resendVerification(email.trim().toLowerCase(), generation);
      assertSessionGeneration(generation);
      set({ busy: false });
      return message;
    } catch (error) {
      if (isSessionCancelled(error)) throw error;
      const message = error instanceof Error ? error.message : 'Unable to send a new code';
      set({ busy: false, error: message });
      throw error;
    }
  },
  refreshProfile: async () => {
    const generation = getSessionGeneration();
    set({ busy: true, error: null });
    try {
      const user = await api.getMe(generation);
      await saveCachedUser(user, generation);
      recordAuthenticatedUser(user.id, generation);
      assertSessionGeneration(generation);
      set({ user, error: null, busy: false });
    } catch (error) {
      if (isSessionCancelled(error)) return;
      if (error instanceof api.ApiError && error.status === 403) {
        await handleAuthoritativeForbidden(error.message, generation);
      } else if (error instanceof api.ApiError && error.status === 401) {
        await handleAuthoritativeUnauthorized(error.message, generation);
      } else {
        assertSessionGeneration(generation);
        set({ busy: false, error: error instanceof Error ? error.message : 'Unable to refresh account' });
      }
    }
  },
  saveProfile: (edit) => writeProfile(set, () => profileApi.updateProfile(edit),
    'Unable to save your profile'),
  saveProfileImage: (kind, draft) => writeProfile(set,
    () => profileApi.uploadProfileImage(kind, draft), 'Unable to upload that image'),
  removeProfileImage: (kind) => writeProfile(set,
    () => profileApi.deleteProfileImage(kind), 'Unable to remove that image'),
  deleteAccount: async (currentPassword) => {
    const generation = getSessionGeneration();
    set({ busy: true, error: null });
    try {
      await profileApi.deleteAccount(currentPassword);
      const clearing = beginPrivateSessionClear(generation);
      set({ user: null, busy: false, error: null, verificationError: null, ready: true });
      await clearing.cleanup;
    } catch (error) {
      if (isSessionCancelled(error)) return;
      assertSessionGeneration(generation);
      set({ busy: false, error: error instanceof Error ? error.message : 'Unable to delete your account' });
      throw error;
    }
  },
  requestPasswordReset: async (email) => {
    const generation = getSessionGeneration();
    set({ busy: true, error: null });
    try {
      const message = await api.requestPasswordReset(email.trim().toLowerCase(), generation);
      assertSessionGeneration(generation);
      set({ busy: false });
      return message;
    } catch (error) {
      if (isSessionCancelled(error)) throw error;
      const message = error instanceof Error ? error.message : 'Unable to send a reset code';
      set({ busy: false, error: message });
      throw error;
    }
  },
  resetPassword: async (email, code, newPassword) => {
    const generation = getSessionGeneration();
    set({ busy: true, error: null });
    try {
      const message = await api.resetPassword(
        email.trim().toLowerCase(), code, newPassword, generation,
      );
      assertSessionGeneration(generation);
      set({ busy: false });
      return message;
    } catch (error) {
      if (isSessionCancelled(error)) throw error;
      const message = error instanceof Error ? error.message : 'Unable to update your password';
      set({ busy: false, error: message });
      throw error;
    }
  },
  logout: async () => {
    set({ busy: true });
    try {
      const pushDeviceId = await getCurrentChatPushDeviceId().catch(() => null);
      await unregisterCurrentChatPushDevice().catch(() => undefined);
      await completeBestEffortLogout(() => {
        const clearing = beginPrivateSessionClear(getSessionGeneration());
        set({ user: null, busy: false, error: null, verificationError: null, ready: true });
        return clearing;
      }, (refreshToken) => api.revokeRefreshToken(refreshToken, pushDeviceId));
    } catch {
      set({ busy: false, error: 'Signed out in this app, but secure device storage could not be cleared. '
        + 'Before restarting, try signing in again after checking available device storage.' });
    }
  },
  clearError: () => set({ error: null }),
}));

import { create } from 'zustand';

import { initializeDatabase } from '@/data/database';
import * as api from '@/services/api';
import { clearSession, getAccessToken, getCachedUser, saveCachedUser } from '@/services/token-storage';
import type { User } from '@/types/models';

interface AuthState {
  user: User | null;
  ready: boolean;
  busy: boolean;
  error: string | null;
  bootstrap: () => Promise<void>;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

export async function handleAuthoritativeForbidden(message: string): Promise<void> {
  const current = useAuthStore.getState().user;
  const status = /suspend/i.test(message) ? 'suspended' : /reject/i.test(message) ? 'rejected' : 'pending';
  if (current) await saveCachedUser({ ...current, status });
  await clearSession();
  useAuthStore.setState({ user: current ? { ...current, status } : null, error: message, ready: true });
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null, ready: false, busy: false, error: null,
  bootstrap: async () => {
    try {
      await initializeDatabase();
      const [cached, token] = await Promise.all([getCachedUser(), getAccessToken()]);
      if (!token) { set({ user: cached?.status === 'pending' ? cached : null, ready: true }); return; }
      try {
        const user = await api.getMe();
        await saveCachedUser(user);
        set({ user, ready: true });
      } catch (error) {
        if (error instanceof api.ApiError && error.status === 403) {
          set({ user: cached, ready: true });
          await handleAuthoritativeForbidden(error.message);
        } else if (error instanceof api.ApiError && error.status === 401) {
          await clearSession();
          set({ user: null, ready: true });
        } else {
          // Active users keep offline access; the backend revalidates status on every sync.
          set({ user: cached, ready: true });
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to open the local journal';
      set({ user: null, ready: true, error: message });
    }
  },
  login: async (email, password) => {
    set({ busy: true, error: null });
    try {
      const user = await api.login(email.trim().toLowerCase(), password);
      set({ user, busy: false });
      return user;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to sign in';
      set({ busy: false, error: message });
      throw error;
    }
  },
  register: async (name, email, password) => {
    set({ busy: true, error: null });
    try {
      const user = await api.register({ name: name.trim(), email: email.trim().toLowerCase(), password });
      await saveCachedUser(user);
      set({ user, busy: false });
      return user;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to register';
      set({ busy: false, error: message });
      throw error;
    }
  },
  refreshProfile: async () => {
    try {
      const user = await api.getMe();
      await saveCachedUser(user);
      set({ user });
    } catch (error) {
      if (error instanceof api.ApiError && error.status === 403) await handleAuthoritativeForbidden(error.message);
      else set({ error: error instanceof Error ? error.message : 'Unable to refresh account' });
    }
  },
  logout: async () => {
    set({ busy: true });
    try { await api.logoutRemote(); } catch { /* Local logout must always succeed. */ }
    await clearSession();
    set({ user: null, busy: false, error: null });
  },
  clearError: () => set({ error: null }),
}));

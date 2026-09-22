import NetInfo from '@react-native-community/netinfo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  focusManager,
  MutationCache,
  onlineManager,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { handleAuthoritativeForbidden, handleAuthoritativeUnauthorized, useAuthStore } from '@/stores/auth-store';

import { ApiError } from './api';
import { isSessionCancelled } from './session-coordinator';
import { getSessionGeneration, subscribeToSessionIdentity } from './token-storage';
import { createChatHistoryPersistence } from './chat-history';
import { removeCachedChat } from './chat-cache';

onlineManager.setEventListener((setOnline) => NetInfo.addEventListener((state) => {
  setOnline(Boolean(state.isConnected && state.isInternetReachable !== false));
}));

let queryClient: QueryClient;

async function handleAuthorizationError(error: unknown): Promise<void> {
  if (!(error instanceof ApiError)) return;
  if (error.sessionGeneration == null || error.sessionGeneration !== getSessionGeneration()) return;
  if (error.status === 403) {
    await handleAuthoritativeForbidden(error.message, error.sessionGeneration);
  } else if (error.status === 401) {
    await handleAuthoritativeUnauthorized(error.message, error.sessionGeneration);
  }
}

queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (error instanceof ApiError && error.status === 404
        && error.sessionGeneration === getSessionGeneration()
        && query.queryKey[0] === 'chats' && typeof query.queryKey[2] === 'string') {
        removeCachedChat(queryClient, query.queryKey[2]);
      }
      void handleAuthorizationError(error).catch(() => undefined);
    },
  }),
  mutationCache: new MutationCache({
    onError: (error) => { void handleAuthorizationError(error).catch(() => undefined); },
  }),
  defaultOptions: {
    queries: {
      networkMode: 'always',
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: (failureCount, error) => !isSessionCancelled(error) && failureCount < 2
        && (!(error instanceof ApiError) || error.status === 0 || error.status >= 500),
      refetchOnReconnect: true,
      refetchOnWindowFocus: true,
    },
    mutations: { networkMode: 'always', retry: false },
  },
});

export { queryClient };
const chatHistory = createChatHistoryPersistence(queryClient, AsyncStorage);

export function ServerStateProvider({ children }: { children: ReactNode }) {
  const ready = useAuthStore((state) => state.ready);
  const accountId = useAuthStore((state) => state.user?.status === 'active' ? state.user.id : null);
  useEffect(() => subscribeToSessionIdentity(() => {
    // Stop pending saves immediately, before the auth-store rerender.
    void chatHistory.setAccount(null).catch(() => undefined);
    queryClient.clear();
  }), []);
  useEffect(() => {
    if (ready) void chatHistory.setAccount(accountId).catch(() => undefined);
  }, [accountId, ready]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const updateFocus = (state: string) => {
      focusManager.setFocused(state === 'active');
      if (state !== 'active') void chatHistory.flush().catch(() => undefined);
    };
    updateFocus(AppState.currentState);
    const subscription = AppState.addEventListener('change', updateFocus);
    return () => subscription.remove();
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

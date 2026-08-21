import NetInfo from '@react-native-community/netinfo';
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

import { handleAuthoritativeForbidden, handleAuthoritativeUnauthorized } from '@/stores/auth-store';

import { ApiError } from './api';
import { isSessionCancelled } from './session-coordinator';
import { getSessionGeneration, subscribeToSessionIdentity } from './token-storage';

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
    onError: (error) => { void handleAuthorizationError(error).catch(() => undefined); },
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

export function ServerStateProvider({ children }: { children: ReactNode }) {
  useEffect(() => subscribeToSessionIdentity(() => queryClient.clear()), []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const updateFocus = (state: string) => focusManager.setFocused(state === 'active');
    updateFocus(AppState.currentState);
    const subscription = AppState.addEventListener('change', updateFocus);
    return () => subscription.remove();
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

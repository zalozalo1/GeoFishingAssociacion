import NetInfo from '@react-native-community/netinfo';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { registerBackgroundSync, synchronize } from '@/services/sync';

export function useSyncLifecycle(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    void registerBackgroundSync().catch(() => undefined);
    void synchronize();
    const networkSubscription = NetInfo.addEventListener((state) => {
      if (state.isConnected) void synchronize();
    });
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void synchronize();
    });
    return () => {
      networkSubscription();
      appStateSubscription.remove();
    };
  }, [enabled]);
}

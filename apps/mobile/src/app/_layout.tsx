import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { colors } from '@/constants/colors';
import { useSyncLifecycle } from '@/hooks/use-sync-lifecycle';
import { useAuthStore } from '@/stores/auth-store';

export default function RootLayout() {
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const user = useAuthStore((state) => state.user);
  const ready = useAuthStore((state) => state.ready);
  useEffect(() => { void bootstrap(); }, [bootstrap]);
  useSyncLifecycle(user?.status === 'active');
  if (!ready) return <View style={styles.gate}><ActivityIndicator size="large" color={colors.primary} /></View>;

  return <>
    <StatusBar style="dark" />
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.background }, headerShadowVisible: false,
      headerTintColor: colors.ink, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Protected guard={user?.status !== 'active'}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={user?.status === 'active'}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="trip/start" options={{ title: 'Start fishing', presentation: 'modal' }} />
        <Stack.Screen name="trip/log" options={{ title: 'Log a past trip', presentation: 'modal' }} />
        <Stack.Screen name="trip/active" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="trip/[id]" options={{ title: 'Trip details' }} />
        <Stack.Screen name="trip/catch" options={{ title: 'Quick catch', presentation: 'modal' }} />
        <Stack.Screen name="trip/action" options={{ title: 'Log update', presentation: 'modal' }} />
      </Stack.Protected>
    </Stack>
  </>;
}

const styles = StyleSheet.create({ gate: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background } });

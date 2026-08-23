import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PrimaryButton } from '@/components/ui';
import { colors } from '@/constants/colors';
import { ServerStateProvider } from '@/services/query-client';
import { useAuthStore } from '@/stores/auth-store';

export default function RootLayout() {
  return <ServerStateProvider><RootNavigator /></ServerStateProvider>;
}

function RootNavigator() {
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const retryVerification = useAuthStore((state) => state.retryVerification);
  const logout = useAuthStore((state) => state.logout);
  const user = useAuthStore((state) => state.user);
  const ready = useAuthStore((state) => state.ready);
  const busy = useAuthStore((state) => state.busy);
  const verificationError = useAuthStore((state) => state.verificationError);
  useEffect(() => { void bootstrap(); }, [bootstrap]);
  if (!ready) return <View style={styles.gate}><ActivityIndicator size="large" color={colors.primary} /></View>;
  if (verificationError) return <SafeAreaView style={styles.gate}>
    <View style={styles.retryCard}>
      <Text style={styles.retryTitle}>Connection needed</Text>
      <Text style={styles.retryBody}>GeoFishing must verify your account before opening your journal.</Text>
      <Text accessibilityLiveRegion="polite" style={styles.retryError}>{verificationError}</Text>
      <PrimaryButton title="Try again" busy={busy} onPress={() => void retryVerification()} />
      <PrimaryButton title="Sign out" variant="secondary" disabled={busy} onPress={() => void logout()} />
    </View>
  </SafeAreaView>;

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
        <Stack.Screen name="trip/log" options={{ title: 'Fishing trip', presentation: 'modal' }} />
        <Stack.Screen name="trip/edit" options={{ title: 'Edit fishing trip', presentation: 'modal' }} />
        <Stack.Screen name="trip/[id]" options={{ title: 'Trip details' }} />
        <Stack.Screen name="trip/comments" options={{ title: 'Comments' }} />
      </Stack.Protected>
    </Stack>
  </>;
}

const styles = StyleSheet.create({
  gate: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, padding: 24 },
  retryCard: { width: '100%', maxWidth: 440, gap: 12 },
  retryTitle: { color: colors.ink, fontSize: 30, fontWeight: '900' },
  retryBody: { color: colors.muted, fontSize: 16, lineHeight: 23 },
  retryError: { color: colors.danger, lineHeight: 20, marginBottom: 8 },
});

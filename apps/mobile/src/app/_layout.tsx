import { Stack } from 'expo-router';
import * as NavigationBar from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { ActivityIndicator, AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useNotifications } from '@/hooks/use-chat-notifications';
import { ServerStateProvider } from '@/services/query-client';
import { useAuthStore } from '@/stores/auth-store';
import { usePreferencesStore } from '@/stores/preferences-store';

export default function RootLayout() {
  useKeepAndroidNavigationBarVisible();
  useApplyAvailableUpdate();
  return <KeyboardProvider>
    <ServerStateProvider><RootNavigator /></ServerStateProvider>
  </KeyboardProvider>;
}

/** Keep Android's system navigation visible, including after returning from full-screen media. */
function useKeepAndroidNavigationBarVisible(): void {
  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const showNavigationBar = () => {
      void NavigationBar.setVisibilityAsync('visible').catch(() => {
        // The system can reject this briefly while an Activity is changing state.
      });
    };

    showNavigationBar();
    const navigationBar = NavigationBar.addVisibilityListener(({ visibility }) => {
      if (visibility === 'hidden') showNavigationBar();
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') showNavigationBar();
    });
    return () => {
      navigationBar.remove();
      appState.remove();
    };
  }, []);
}

/**
 * The native updater checks during launch. This foreground check is a second path for
 * internal-distribution APKs: it downloads a compatible update and immediately switches
 * to it instead of depending on the user force-closing the app twice.
 */
function useApplyAvailableUpdate(): void {
  useEffect(() => {
    if (__DEV__ || !Updates.isEnabled) return;
    let mounted = true;
    let checking = false;

    const apply = async () => {
      if (checking) return;
      checking = true;
      try {
        const available = await Updates.checkForUpdateAsync();
        if (!mounted || !available.isAvailable) return;
        const fetched = await Updates.fetchUpdateAsync();
        if (!mounted || !fetched.isNew) return;
        await Updates.reloadAsync();
      } catch {
        // A network failure must never prevent the embedded app from opening. The native
        // launch check and the next foreground launch will retry automatically.
      } finally {
        checking = false;
      }
    };

    void apply();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void apply();
    });
    return () => {
      mounted = false;
      appState.remove();
    };
  }, []);
}

function RootNavigator() {
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const retryVerification = useAuthStore((state) => state.retryVerification);
  const logout = useAuthStore((state) => state.logout);
  const user = useAuthStore((state) => state.user);
  const ready = useAuthStore((state) => state.ready);
  const busy = useAuthStore((state) => state.busy);
  const verificationError = useAuthStore((state) => state.verificationError);
  const hydratePreferences = usePreferencesStore((state) => state.hydrate);
  const preferencesHydrated = usePreferencesStore((state) => state.hydrated);
  const { t } = useTranslation();
  useNotifications(ready && preferencesHydrated && !verificationError && user?.status === 'active' ? user.id : null);
  useEffect(() => { void bootstrap(); }, [bootstrap]);
  // Device preferences are not part of the session, so they load alongside it rather than
  // after it: they decide what the first screen renders, signed in or not.
  useEffect(() => { void hydratePreferences(); }, [hydratePreferences]);

  if (!ready || !preferencesHydrated) return <View style={styles.gate}><ActivityIndicator size="large" color={colors.primary} /></View>;
  if (verificationError) return <SafeAreaView style={styles.gate}>
    <View style={styles.retryCard}>
      <View style={styles.retryIcon}><Text style={styles.retryGlyph}>!</Text></View>
      <Text style={styles.retryTitle}>{t('Connection needed')}</Text>
      <Text style={styles.retryBody}>{t('GeoFishing must verify your account before opening your journal.')}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.retryError}>{verificationError}</Text>
      <Button icon="refresh" title={t('Try again')} busy={busy} onPress={() => void retryVerification()} />
      <Button title={t('Sign out')} variant="ghost" disabled={busy} onPress={() => void logout()} />
    </View>
  </SafeAreaView>;

  return <>
    <StatusBar style="dark" />
    <Stack screenOptions={{
      headerStyle: { backgroundColor: colors.surface },
      headerShadowVisible: false,
      headerTintColor: colors.primaryDark,
      headerTitleStyle: { ...type.subhead, color: colors.ink },
      contentStyle: { backgroundColor: colors.background },
    }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="settings/privacy" options={{ title: 'Privacy policy' }} />
      <Stack.Screen name="settings/terms" options={{ title: 'Terms of use' }} />
      <Stack.Protected guard={user?.status !== 'active'}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={user?.status === 'active'}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="trip/log" options={{ title: t('How did you fish?'), presentation: 'modal' }} />
        <Stack.Screen name="trip/edit" options={{ title: t('Edit fishing trip'), presentation: 'modal' }} />
        <Stack.Screen name="trip/[id]" options={{ title: t('Trip') }} />
        <Stack.Screen name="notifications" options={{ title: t('Notifications') }} />
        <Stack.Screen name="member/[id]" options={{ title: t('Profile') }} />
        <Stack.Screen name="spot/[id]" options={{ title: t('Fishing spot') }} />
        <Stack.Screen name="chat/new" options={{ title: t('New chat'), presentation: 'modal' }} />
        <Stack.Screen name="chat/[id]" options={{ title: t('Chat') }} />
        <Stack.Screen name="chat/[id]/info" options={{ title: t('Chat info') }} />
        <Stack.Screen name="chat/[id]/media" options={{ title: t('Photos') }} />
        <Stack.Screen name="chat/[id]/video" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
        <Stack.Screen name="settings/index" options={{ title: t('Settings') }} />
        <Stack.Screen name="settings/profile" options={{ title: t('Edit profile') }} />
        <Stack.Screen name="settings/about" options={{ title: t('About') }} />
        <Stack.Screen name="settings/legal" options={{ title: 'Privacy & account deletion' }} />
        <Stack.Screen name="settings/delete-account" options={{ title: 'Delete account' }} />
      </Stack.Protected>
    </Stack>
  </>;
}

const styles = StyleSheet.create({
  gate: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, padding: spacing.xl },
  retryCard: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: spacing.md },
  retryIcon: {
    width: 56, height: 56, borderRadius: 28, backgroundColor: colors.dangerSoft,
    alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm,
  },
  retryGlyph: { ...type.title, color: colors.danger },
  retryTitle: { ...type.display, color: colors.ink },
  retryBody: { ...type.body, color: colors.muted },
  retryError: {
    ...type.callout, color: colors.danger, backgroundColor: colors.dangerSoft,
    padding: spacing.md, borderRadius: radii.md, marginBottom: spacing.xs,
  },
});

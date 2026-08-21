import { router } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Card, PrimaryButton, ScreenHeader } from '@/components/ui';
import { colors, spacing } from '@/constants/colors';
import { useAuthStore } from '@/stores/auth-store';

export default function Profile() {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const busy = useAuthStore((state) => state.busy);
  const error = useAuthStore((state) => state.error);

  return <SafeAreaView style={styles.safe} edges={['top']}>
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void refreshProfile()} tintColor={colors.primary} />}
    >
      <ScreenHeader eyebrow="Association member" title="Profile" />
      <Card>
        <Text style={styles.name}>{user?.name}</Text>
        <Text style={styles.meta}>{user?.email}</Text>
        <Text style={styles.badge}>{user?.status}</Text>
      </Card>
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      <PrimaryButton title="Refresh account" busy={busy} onPress={() => void refreshProfile()} />
      <PrimaryButton title="Sign out" variant="secondary" disabled={busy} onPress={async () => {
        await logout();
        router.replace('/(auth)/login');
      }} />
      <Text style={styles.note}>Your journal is saved securely to your GeoFishing account.</Text>
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: spacing.lg, gap: spacing.md, flexGrow: 1 },
  name: { fontSize: 22, fontWeight: '900', color: colors.ink },
  meta: { color: colors.muted, marginTop: 5 },
  badge: { alignSelf: 'flex-start', color: colors.primary, fontWeight: '800', marginTop: 16, textTransform: 'uppercase' },
  error: { color: colors.danger, textAlign: 'center' },
  note: { color: colors.muted, textAlign: 'center', lineHeight: 20, marginTop: 10 },
});

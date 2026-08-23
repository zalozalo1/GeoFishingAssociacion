import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PrimaryButton } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { useAuthStore } from '@/stores/auth-store';

export default function PendingScreen() {
  const params = useLocalSearchParams<{ email?: string }>();
  const { user, logout, busy } = useAuthStore();
  // Straight after verification there is no session yet, so the address arrives as a
  // route param; a signed-in member who is suspended or rejected has a cached user.
  const email = params.email ?? user?.email;
  const status = user?.status ?? 'pending';
  const copy = status === 'rejected' ? ['Registration not approved', 'Contact the association if you believe this was a mistake.']
    : status === 'suspended' ? ['Account suspended', 'Your journal is unavailable until an administrator reactivates the account.']
      : ['Awaiting confirmation',
        'Your email address is confirmed. An administrator is reviewing your registration, '
        + 'and we will email you as soon as your account is approved.'];
  return <SafeAreaView style={styles.safe}><View style={styles.content}>
    <View style={styles.icon}><Text style={styles.iconText}>✓</Text></View><Text style={styles.title}>{copy[0]}</Text><Text style={styles.body}>{copy[1]}</Text>
    {email ? <Text style={styles.email}>{email}</Text> : null}
    {status === 'pending' ? <PrimaryButton title="Try signing in" busy={busy} onPress={async () => { await logout(); router.replace('/(auth)/login'); }} />
      : <PrimaryButton title="Back to sign in" variant="secondary" busy={busy} onPress={async () => { await logout(); router.replace('/(auth)/login'); }} />}
  </View></SafeAreaView>;
}
const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: colors.background }, content: { width: '100%', maxWidth: 520, alignSelf: 'center', flex: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.md },
  icon: { width: 76, height: 76, borderRadius: radii.pill, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md },
  iconText: { color: colors.primary, fontSize: 36, fontWeight: '900' }, title: { color: colors.ink, fontSize: 31, fontWeight: '900' },
  body: { color: colors.muted, fontSize: 17, lineHeight: 25, marginBottom: spacing.sm }, email: { color: colors.ink, fontWeight: '700', marginBottom: spacing.lg },
});

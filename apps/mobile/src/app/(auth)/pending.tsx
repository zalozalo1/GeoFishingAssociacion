import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';

export default function PendingScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ email?: string }>();
  const { user, logout, busy } = useAuthStore();
  // Straight after verification there is no session yet, so the address arrives as a
  // route param; a signed-in member who is suspended or rejected has a cached user.
  const email = params.email ?? user?.email;
  const status = user?.status ?? 'pending';
  const copy = status === 'rejected'
    ? [t('Registration not approved'), t('Contact the association if you believe this was a mistake.')]
    : status === 'suspended'
      ? [t('Account suspended'), t('Your journal is unavailable until an administrator reactivates the account.')]
      : [t('Awaiting confirmation'), t('Your email address is confirmed. An administrator is reviewing your registration, and we will email you as soon as your account is approved.')];
  return <SafeAreaView style={styles.safe}><View style={styles.content}>
    <View style={styles.icon}><Text style={styles.iconText}>✓</Text></View><Text style={styles.title}>{copy[0]}</Text><Text style={styles.body}>{copy[1]}</Text>
    {email ? <Text style={styles.email}>{email}</Text> : null}
    {status === 'pending' ? <Button size="lg" title={t('Try signing in')} busy={busy} onPress={async () => { await logout(); router.replace('/(auth)/login'); }} />
      : <Button size="lg" title={t('Back to sign in')} variant="secondary" busy={busy} onPress={async () => { await logout(); router.replace('/(auth)/login'); }} />}
  </View></SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%', maxWidth: 480, alignSelf: 'center', flex: 1,
    justifyContent: 'center', padding: spacing.xl, gap: spacing.md,
  },
  icon: {
    width: 72, height: 72, borderRadius: radii.pill, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md,
  },
  iconText: { ...type.display, color: colors.primary },
  title: { ...type.display, color: colors.ink },
  body: { ...type.body, color: colors.muted, marginBottom: spacing.sm },
  email: { ...type.bodyStrong, color: colors.ink, marginBottom: spacing.lg },
});

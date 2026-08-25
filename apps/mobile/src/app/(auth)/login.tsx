import { Ionicons } from '@expo/vector-icons';
import { Link, router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Field } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { ApiError } from '@/services/api-error';
import { useAuthStore } from '@/stores/auth-store';

export default function LoginScreen() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const { login, busy, error, clearError } = useAuthStore();

  const submit = async () => {
    clearError();
    if (!email.trim() || !password) return;
    try {
      const user = await login(email, password);
      router.replace(user.status === 'active' ? '/(tabs)' : '/(auth)/pending');
    } catch (reason) {
      // A 403 for an unconfirmed address is actionable: the code screen can clear it,
      // while the generic error text on this screen cannot.
      if (reason instanceof ApiError && reason.status === 403 && /not confirmed/i.test(reason.message)) {
        router.replace({ pathname: '/(auth)/verify-email', params: { email: email.trim().toLowerCase() } });
      }
    }
  };

  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}>
          <View style={styles.mark}><Ionicons color={colors.white} name="fish" size={24} /></View>
          <View>
            <Text style={styles.brandName}>{t('GeoFishing')}</Text>
            <Text style={styles.brandMeta}>{t('Association journal')}</Text>
          </View>
        </View>

        <Text style={styles.title}>{t('Welcome back')}</Text>
        <Text style={styles.subtitle}>{t("Sign in to open your fishing journal and the club's shared trips.")}</Text>

        <View style={styles.form}>
          <Field
            autoCapitalize="none"
            autoComplete="email"
            icon="mail-outline"
            keyboardType="email-address"
            label={t('Email')}
            onChangeText={setEmail}
            placeholder={t('you@example.com')}
            value={email}
          />
          <Field
            autoComplete="current-password"
            icon="lock-closed-outline"
            label={t('Password')}
            onChangeText={setPassword}
            secureTextEntry={!reveal}
            value={password}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: reveal }}
            hitSlop={8}
            onPress={() => setReveal((value) => !value)}
            style={styles.reveal}
          >
            <Ionicons color={colors.muted} name={reveal ? 'eye-off-outline' : 'eye-outline'} size={16} />
            <Text style={styles.revealText}>{t(reveal ? 'Hide password' : 'Show password')}</Text>
          </Pressable>

          {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}

          <Button
            busy={busy}
            disabled={!email.trim() || !password}
            size="lg"
            title={t('Sign in')}
            onPress={() => void submit()}
          />
        </View>

        <Text style={styles.footer}>
          {t('New to the association?')} <Link href="/(auth)/register" style={styles.link}>{t('Create an account')}</Link>
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%', maxWidth: 480, alignSelf: 'center', flexGrow: 1,
    justifyContent: 'center', padding: spacing.xl,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.huge },
  mark: {
    width: 48, height: 48, borderRadius: radii.md, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  brandName: { ...type.subhead, color: colors.ink },
  brandMeta: { ...type.caption, color: colors.muted },
  title: { ...type.display, fontSize: 34, lineHeight: 40, color: colors.ink },
  subtitle: { ...type.body, color: colors.muted, marginTop: spacing.sm, marginBottom: spacing.xl },
  form: { gap: spacing.xs },
  reveal: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 36 },
  revealText: { ...type.caption, fontWeight: '600', color: colors.muted },
  error: { ...type.callout, color: colors.danger, marginVertical: spacing.sm },
  footer: { ...type.callout, textAlign: 'center', color: colors.muted, marginTop: spacing.xl },
  link: { color: colors.primary, fontWeight: '700' },
});

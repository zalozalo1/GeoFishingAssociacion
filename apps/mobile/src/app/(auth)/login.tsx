import Ionicons from '@expo/vector-icons/Ionicons';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Field } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { ApiError } from '@/services/api-error';
import { useAuthStore } from '@/stores/auth-store';

export default function LoginScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ passwordReset?: string }>();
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
    <KeyboardAwareScrollView
      bottomOffset={spacing.lg}
      contentContainerStyle={styles.content}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
        <View style={styles.brand}>
          <View style={styles.mark}><Ionicons color={colors.white} name="fish" size={24} /></View>
          <View>
            <Text style={styles.brandName}>{t('GeoFishing')}</Text>
            <Text style={styles.brandMeta}>{t('Association journal')}</Text>
          </View>
        </View>

        <Text style={styles.title}>{t('Sign in to your account')}</Text>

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
            trailing={<Pressable
              accessibilityLabel={t(reveal ? 'Hide password' : 'Show password')}
              accessibilityRole="button"
              accessibilityState={{ selected: reveal }}
              hitSlop={8}
              onPress={() => setReveal((value) => !value)}
            >
              <Ionicons color={colors.muted} name={reveal ? 'eye-off-outline' : 'eye-outline'} size={20} />
            </Pressable>}
            value={password}
          />

          <Link href="/(auth)/forgot-password" style={styles.forgot}>
            {t('Forgot password?')}
          </Link>

          {params.passwordReset === 'true'
            ? <Text accessibilityLiveRegion="polite" style={styles.notice}>
              {t('Password updated. Sign in with your new password.')}
            </Text>
            : null}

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
    </KeyboardAwareScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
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
  form: { gap: spacing.xs },
  error: { ...type.callout, color: colors.danger, marginVertical: spacing.sm },
  notice: { ...type.callout, color: colors.primaryDark, marginBottom: spacing.sm },
  forgot: { ...type.callout, color: colors.primary, fontWeight: '700', textAlign: 'right', marginBottom: spacing.sm },
  footer: { ...type.callout, textAlign: 'center', color: colors.muted, marginTop: spacing.xl },
  link: { color: colors.primary, fontWeight: '700' },
});

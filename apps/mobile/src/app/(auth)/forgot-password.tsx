import { Link, router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Field } from '@/components/ui';
import { colors, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';

export default function ForgotPasswordScreen() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const { requestPasswordReset, busy, error, clearError } = useAuthStore();

  const submit = async () => {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return;
    clearError();
    try {
      await requestPasswordReset(normalized);
      router.push({ pathname: '/(auth)/reset-password', params: { email: normalized } });
    } catch { /* The store error stays visible. */ }
  };

  return <SafeAreaView style={styles.safe}>
    <KeyboardAwareScrollView
      bottomOffset={spacing.lg}
      contentContainerStyle={styles.content}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.eyebrow}>{t('Account recovery')}</Text>
      <Text style={styles.title}>{t('Forgot your password?')}</Text>
      <Text style={styles.subtitle}>
        {t("Enter your email and we'll send you a six-digit reset code.")}
      </Text>

      <View style={styles.form}>
        <Field
          autoCapitalize="none"
          autoComplete="email"
          icon="mail-outline"
          keyboardType="email-address"
          label={t('Email')}
          onChangeText={(value) => { clearError(); setEmail(value); }}
          onSubmitEditing={() => void submit()}
          placeholder={t('you@example.com')}
          returnKeyType="send"
          value={email}
        />
        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        <Button
          busy={busy}
          disabled={!email.trim()}
          icon="mail-outline"
          size="lg"
          title={t('Send reset code')}
          onPress={() => void submit()}
        />
      </View>

      <Link href="/(auth)/login" replace style={styles.link}>{t('Back to sign in')}</Link>
    </KeyboardAwareScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%', maxWidth: 480, alignSelf: 'center', flexGrow: 1,
    justifyContent: 'center', padding: spacing.xl,
  },
  eyebrow: { ...type.overline, color: colors.primary, marginBottom: spacing.sm },
  title: { ...type.display, fontSize: 32, lineHeight: 38, color: colors.ink },
  subtitle: { ...type.body, color: colors.muted, marginVertical: spacing.md },
  form: { gap: spacing.xs },
  error: { ...type.callout, color: colors.danger, marginBottom: spacing.sm },
  link: {
    color: colors.primary, fontWeight: '700', textAlign: 'center', marginTop: spacing.xl,
  },
});

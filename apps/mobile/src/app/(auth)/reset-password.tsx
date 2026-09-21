import Ionicons from '@expo/vector-icons/Ionicons';
import { Link, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Field } from '@/components/ui';
import { colors, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

export default function ResetPasswordScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState((params.email ?? '').trim().toLowerCase());
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [localError, setLocalError] = useState('');
  const [notice, setNotice] = useState('');
  const [cooldown, setCooldown] = useState(params.email ? RESEND_SECONDS : 0);
  const { resetPassword, requestPasswordReset, busy, error, clearError } = useAuthStore();

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const clearMessages = () => {
    clearError();
    setLocalError('');
    setNotice('');
  };

  const submit = async () => {
    clearMessages();
    if (password !== confirmPassword) {
      setLocalError(t('Passwords do not match.'));
      return;
    }
    try {
      await resetPassword(email, code, password);
      router.replace({ pathname: '/(auth)/login', params: { passwordReset: 'true' } });
    } catch { /* The store error stays visible. */ }
  };

  const resend = async () => {
    if (cooldown > 0 || !email.trim()) return;
    clearMessages();
    try {
      await requestPasswordReset(email);
      setNotice(t('If an account exists for that address, a new reset code is on its way.'));
      setCooldown(RESEND_SECONDS);
      setCode('');
    } catch { /* The store error stays visible. */ }
  };

  const ready = Boolean(
    email.trim() && code.length === CODE_LENGTH && password.length >= 10 && confirmPassword,
  );
  const eye = <Pressable
    accessibilityLabel={t(reveal ? 'Hide password' : 'Show password')}
    accessibilityRole="button"
    accessibilityState={{ selected: reveal }}
    hitSlop={8}
    onPress={() => setReveal((value) => !value)}
  >
    <Ionicons color={colors.muted} name={reveal ? 'eye-off-outline' : 'eye-outline'} size={20} />
  </Pressable>;

  return <SafeAreaView style={styles.safe}>
    <KeyboardAwareScrollView
      bottomOffset={spacing.lg}
      contentContainerStyle={styles.content}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.eyebrow}>{t('Check your email')}</Text>
      <Text style={styles.title}>{t('Reset your password')}</Text>
      <Text style={styles.subtitle}>
        {t('Enter the reset code and choose a new password with at least %{count} characters.', {
          count: 10,
        })}
      </Text>

      <View style={styles.form}>
        <Field
          autoCapitalize="none"
          autoComplete="email"
          icon="mail-outline"
          keyboardType="email-address"
          label={t('Email')}
          onChangeText={(value) => { clearMessages(); setEmail(value); }}
          placeholder={t('you@example.com')}
          value={email}
        />
        <Field
          autoComplete="one-time-code"
          icon="keypad-outline"
          keyboardType="number-pad"
          label={t('Reset code')}
          maxLength={CODE_LENGTH}
          onChangeText={(value) => { clearMessages(); setCode(value.replace(/\D/g, '')); }}
          textContentType="oneTimeCode"
          value={code}
        />
        <Field
          autoComplete="new-password"
          hint={t('At least %{count} characters.', { count: 10 })}
          icon="lock-closed-outline"
          label={t('New password')}
          onChangeText={(value) => { clearMessages(); setPassword(value); }}
          secureTextEntry={!reveal}
          trailing={eye}
          value={password}
        />
        <Field
          autoComplete="new-password"
          icon="lock-closed-outline"
          label={t('Confirm new password')}
          onChangeText={(value) => { clearMessages(); setConfirmPassword(value); }}
          onSubmitEditing={() => { if (ready) void submit(); }}
          secureTextEntry={!reveal}
          value={confirmPassword}
        />

        {localError || error
          ? <Text accessibilityLiveRegion="polite" style={styles.error}>{localError || error}</Text>
          : null}
        {notice && !error
          ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text>
          : null}

        <Button
          busy={busy}
          disabled={!ready}
          size="lg"
          title={t('Update password')}
          onPress={() => void submit()}
        />
        <Button
          disabled={cooldown > 0 || busy || !email.trim()}
          title={cooldown > 0
            ? t('Send a new code in %{seconds}s', { seconds: cooldown })
            : t('Send a new code')}
          variant="secondary"
          onPress={() => void resend()}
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
  notice: { ...type.callout, color: colors.primaryDark, marginBottom: spacing.sm },
  link: {
    color: colors.primary, fontWeight: '700', textAlign: 'center', marginTop: spacing.xl,
  },
});

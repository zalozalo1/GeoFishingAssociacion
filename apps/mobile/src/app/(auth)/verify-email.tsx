import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;

export default function VerifyEmailScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ email?: string; emailSent?: string }>();
  const { user, verifyEmail, resendVerification, busy, error, clearError, logout } = useAuthStore();
  const email = (params.email ?? user?.email ?? '').trim().toLowerCase();
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState(
    params.emailSent === 'false'
      ? t('We could not send the email just now. Tap "Send a new code" to try again.')
      : '',
  );
  // Registration has just mailed a code, so hold the resend. Arriving from a failed
  // sign-in means the last code is old or gone, so a new one must be one tap away.
  const [cooldown, setCooldown] = useState(params.emailSent === undefined ? 0 : RESEND_SECONDS);
  const inputRef = useRef<TextInput>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const onChangeCode = useCallback((value: string) => {
    clearError();
    setNotice('');
    setCode(value.replace(/\D/g, '').slice(0, CODE_LENGTH));
  }, [clearError]);

  const submit = useCallback(async (value: string) => {
    if (value.length !== CODE_LENGTH || !email) return;
    try {
      const confirmed = await verifyEmail(email, value);
      router.replace({ pathname: '/(auth)/pending', params: { email: confirmed } });
    } catch { /* Render the store error. */ }
  }, [email, verifyEmail]);

  // Submitting on the last digit is what people expect from a code field, and the
  // button stays for anyone who pastes the code or uses a keyboard "done" action.
  useEffect(() => { if (code.length === CODE_LENGTH) void submit(code); }, [code, submit]);

  const resend = async () => {
    if (cooldown > 0 || !email) return;
    setCode('');
    try {
      setNotice(await resendVerification(email));
      setCooldown(RESEND_SECONDS);
    } catch { /* Render the store error. */ }
  };

  const digits = Array.from({ length: CODE_LENGTH }, (_, index) => code[index] ?? '');

  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>{t('Step 1 of 2')}</Text>
        <Text style={styles.title}>{t('Confirm your email')}</Text>
        <Text style={styles.subtitle}>{t('We sent a %{count}-digit code to %{email}. Enter it below to prove the address is yours.', {
          count: CODE_LENGTH,
          email: email || t('your email address'),
        })}</Text>

        <Pressable accessibilityRole="button" accessibilityLabel={t('Enter verification code')}
          onPress={() => inputRef.current?.focus()} style={styles.boxes}>
          {digits.map((digit, index) => (
            <View key={index} style={[styles.box, index === code.length && styles.boxActive]}>
              <Text style={styles.boxText}>{digit}</Text>
            </View>
          ))}
        </Pressable>
        <TextInput ref={inputRef} value={code} onChangeText={onChangeCode} autoFocus
          accessibilityLabel={t('Verification code')} keyboardType="number-pad" textContentType="oneTimeCode"
          autoComplete="one-time-code" maxLength={CODE_LENGTH} style={styles.hiddenInput}
          onSubmitEditing={() => void submit(code)} />

        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        {notice && !error ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}

        <View style={styles.actions}>
          <Button title={t('Confirm email')} size="lg" busy={busy} disabled={code.length !== CODE_LENGTH}
            onPress={() => void submit(code)} />
          <Button variant="secondary" disabled={cooldown > 0 || busy}
            title={cooldown > 0 ? t('Send a new code in %{seconds}s', { seconds: cooldown }) : t('Send a new code')}
            onPress={() => void resend()} />
        </View>

        <Text style={styles.footer}>
          {t('Wrong address?')}{' '}
          <Text accessibilityRole="link" style={styles.link}
            onPress={async () => { await logout(); router.replace('/(auth)/register'); }}>
            {t('Start over')}
          </Text>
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
  eyebrow: { ...type.overline, color: colors.primary, marginBottom: spacing.sm },
  title: { ...type.display, fontSize: 32, lineHeight: 38, color: colors.ink },
  subtitle: { ...type.body, color: colors.muted, marginVertical: spacing.md },
  email: { color: colors.ink, fontWeight: '700' },
  boxes: { flexDirection: 'row', gap: spacing.sm, marginVertical: spacing.md },
  box: {
    flex: 1, aspectRatio: 0.78, maxHeight: 68, borderRadius: radii.md, borderWidth: 1.5,
    borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center',
  },
  boxActive: { borderColor: colors.primary, backgroundColor: colors.primaryFaint },
  boxText: { ...type.display, fontSize: 26, lineHeight: 32, color: colors.ink },
  actions: { gap: spacing.sm },
  // Kept on screen (not display:none) so the software keyboard and one-time-code
  // autofill still bind to a real, focusable input.
  hiddenInput: { position: 'absolute', opacity: 0, height: 1, width: 1 },
  error: { ...type.callout, color: colors.danger, marginBottom: spacing.md },
  notice: { ...type.callout, color: colors.primaryDark, marginBottom: spacing.md },
  footer: { ...type.callout, textAlign: 'center', color: colors.muted, marginTop: spacing.xl },
  link: { color: colors.primary, fontWeight: '700' },
});

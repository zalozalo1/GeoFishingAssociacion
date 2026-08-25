import { Ionicons } from '@expo/vector-icons';
import { Link, router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Field } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';

const MIN_PASSWORD_LENGTH = 10;

export default function RegisterScreen() {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { register, busy, error } = useAuthStore();
  const valid = name.trim().length >= 2 && /\S+@\S+\.\S+/.test(email) && password.length >= MIN_PASSWORD_LENGTH;

  const submit = async () => {
    if (!valid) return;
    try {
      const { email: address, verificationEmailSent } = await register(name, email, password);
      router.replace({
        pathname: '/(auth)/verify-email',
        params: { email: address, emailSent: String(verificationEmailSent) },
      });
    } catch { /* Render store error. */ }
  };

  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>{t('Join the association')}</Text>
        <Text style={styles.title}>{t('Create account')}</Text>
        <Text style={styles.subtitle}>{t('We email a six-digit code to confirm your address. An administrator then reviews your registration before journal access is enabled.')}</Text>

        <View style={styles.steps}>
          <Step icon="mail-outline" label={t('Confirm email')} />
          <View style={styles.stepLine} />
          <Step icon="shield-checkmark-outline" label={t('Admin review')} />
          <View style={styles.stepLine} />
          <Step icon="boat-outline" label={t('Start logging')} />
        </View>

        <Field autoComplete="name" icon="person-outline" label={t('Full name')} onChangeText={setName} value={name} />
        <Field
          autoCapitalize="none"
          autoComplete="email"
          icon="mail-outline"
          keyboardType="email-address"
          label={t('Email')}
          onChangeText={setEmail}
          value={email}
        />
        <Field
          autoComplete="new-password"
          error={password.length > 0 && password.length < MIN_PASSWORD_LENGTH
            ? t('Use at least %{count} characters.', { count: MIN_PASSWORD_LENGTH }) : undefined}
          hint={password.length ? undefined : t('At least %{count} characters.', { count: MIN_PASSWORD_LENGTH })}
          icon="lock-closed-outline"
          label={t('Password')}
          onChangeText={setPassword}
          secureTextEntry
          value={password}
        />

        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}

        <Button busy={busy} disabled={!valid} size="lg" title={t('Submit registration')} onPress={() => void submit()} />

        <Text style={styles.footer}>
          {t('Already registered?')} <Link href="/(auth)/login" style={styles.link}>{t('Sign in')}</Link>
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

function Step({ icon, label }: { icon: keyof typeof Ionicons.glyphMap; label: string }) {
  return <View style={styles.step}>
    <View style={styles.stepIcon}><Ionicons color={colors.primaryDark} name={icon} size={16} /></View>
    <Text numberOfLines={2} style={styles.stepLabel}>{label}</Text>
  </View>;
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
  subtitle: { ...type.body, color: colors.muted, marginTop: spacing.sm },
  steps: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs,
    marginVertical: spacing.xl, paddingVertical: spacing.md, paddingHorizontal: spacing.sm,
    borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderSoft,
  },
  step: { flex: 1, alignItems: 'center', gap: 6 },
  stepIcon: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center',
  },
  stepLabel: { ...type.caption, fontSize: 10, color: colors.muted, textAlign: 'center' },
  stepLine: { height: 1, flex: 0.3, backgroundColor: colors.border, marginTop: 17 },
  error: { ...type.callout, color: colors.danger, marginBottom: spacing.md },
  footer: { ...type.callout, textAlign: 'center', color: colors.muted, marginTop: spacing.xl },
  link: { color: colors.primary, fontWeight: '700' },
});

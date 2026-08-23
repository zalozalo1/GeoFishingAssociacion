import { Link, router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Field, PrimaryButton } from '@/components/ui';
import { colors, spacing } from '@/constants/colors';
import { useAuthStore } from '@/stores/auth-store';

export default function RegisterScreen() {
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const { register, busy, error } = useAuthStore();
  const valid = name.trim().length >= 2 && /\S+@\S+\.\S+/.test(email) && password.length >= 10;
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
  return <SafeAreaView style={styles.safe}><KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.eyebrow}>Join the association</Text><Text style={styles.title}>Create account</Text>
      <Text style={styles.subtitle}>We email you a code to confirm your address. An administrator then reviews your registration before journal access is enabled.</Text>
      <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" />
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password"
        error={password.length > 0 && password.length < 10 ? 'Use at least 10 characters.' : undefined} />
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      <PrimaryButton title="Submit registration" busy={busy} disabled={!valid} onPress={() => void submit()} />
      <Text style={styles.footer}>Already registered? <Link href="/(auth)/login" style={styles.link}>Sign in</Link></Text>
    </ScrollView>
  </KeyboardAvoidingView></SafeAreaView>;
}
const styles = StyleSheet.create({
  flex: { flex: 1 }, safe: { flex: 1, backgroundColor: colors.background }, content: { width: '100%', maxWidth: 520, alignSelf: 'center', flexGrow: 1, justifyContent: 'center', padding: spacing.lg },
  eyebrow: { color: colors.primary, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 },
  title: { color: colors.ink, fontSize: 34, fontWeight: '900' }, subtitle: { color: colors.muted, fontSize: 16, lineHeight: 24, marginVertical: spacing.lg },
  error: { color: colors.danger, marginBottom: spacing.md }, footer: { textAlign: 'center', color: colors.muted, marginTop: spacing.lg },
  link: { color: colors.primary, fontWeight: '800' },
});

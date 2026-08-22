import { Link, router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Field, PrimaryButton } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { ApiError } from '@/services/api-error';
import { useAuthStore } from '@/stores/auth-store';

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.brand}><Text style={styles.mark}>GFA</Text><Text style={styles.brandName}>GeoFishing</Text></View>
        <Text style={styles.title}>Welcome back</Text>
        <Text style={styles.subtitle}>Sign in to open your fishing journal and saved trips.</Text>
        <View style={styles.form}>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" />
          {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
          <PrimaryButton title="Sign in" busy={busy} onPress={() => void submit()} disabled={!email.trim() || !password} />
        </View>
        <Text style={styles.footer}>New to the association? <Link href="/(auth)/register" style={styles.link}>Create an account</Link></Text>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 }, safe: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', flexGrow: 1, justifyContent: 'center', padding: spacing.lg },
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: 42 },
  mark: { color: colors.white, backgroundColor: colors.primary, borderRadius: radii.sm, overflow: 'hidden',
    paddingHorizontal: 10, paddingVertical: 8, fontWeight: '900' },
  brandName: { color: colors.ink, fontSize: 20, fontWeight: '800' },
  title: { color: colors.ink, fontSize: 36, fontWeight: '900', letterSpacing: -1 },
  subtitle: { color: colors.muted, fontSize: 17, lineHeight: 25, marginTop: spacing.sm, marginBottom: spacing.xl },
  form: { gap: 2 }, error: { color: colors.danger, marginBottom: spacing.md },
  footer: { textAlign: 'center', color: colors.muted, marginTop: spacing.lg }, link: { color: colors.primary, fontWeight: '800' },
});

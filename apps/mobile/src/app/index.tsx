import { Redirect } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { colors } from '@/constants/colors';
import { useAuthStore } from '@/stores/auth-store';

export default function Index() {
  const { ready, user } = useAuthStore();
  if (!ready) return <View style={styles.loading}><ActivityIndicator color={colors.primary} size="large" /></View>;
  if (!user) return <Redirect href="/(auth)/login" />;
  if (!user.emailVerified && user.status === 'pending') {
    return <Redirect href={{ pathname: '/(auth)/verify-email', params: { email: user.email } }} />;
  }
  if (user.status !== 'active') return <Redirect href="/(auth)/pending" />;
  return <Redirect href="/(tabs)" />;
}

const styles = StyleSheet.create({ loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background } });

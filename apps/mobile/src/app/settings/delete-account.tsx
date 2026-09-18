import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import { Button, Field, SettingsScreenContent } from '@/components/ui';
import { legalCopy } from '@/content/legal';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useAuthStore } from '@/stores/auth-store';
import { usePreference } from '@/stores/preferences-store';

export default function DeleteAccount() {
  const deleteAccount = useAuthStore((state) => state.deleteAccount);
  const busy = useAuthStore((state) => state.busy);
  const language = usePreference('language');
  const copy = legalCopy[language].deletion;
  const [password, setPassword] = useState('');

  const confirmDeletion = () => {
    if (!password) return;
    Alert.alert(
      copy.confirmTitle,
      copy.confirmBody,
      [
        { text: copy.cancel, style: 'cancel' },
        {
          text: copy.deleteButton, style: 'destructive', onPress: () => void deleteAccount(password)
            .then(() => router.replace('/(auth)/login'))
            .catch((error: unknown) => Alert.alert(
              copy.errorTitle, error instanceof Error ? error.message : copy.retry,
            )),
        },
      ],
    );
  };

  return <KeyboardAwareScrollView
    bottomOffset={spacing.lg}
    contentContainerStyle={styles.scroll}
    keyboardDismissMode="interactive"
    keyboardShouldPersistTaps="handled"
  >
    <SettingsScreenContent>
      <Stack.Screen options={{ title: copy.title }} />
      <View style={styles.warning}>
        <Text style={styles.title}>{copy.permanent}</Text>
        <Text style={styles.body}>{copy.description}</Text>
      </View>
      <View style={styles.form}>
        <Text style={styles.heading}>{copy.confirmation}</Text>
        <Field
          autoCapitalize="none"
          autoComplete="current-password"
          hint={copy.passwordHint}
          label={copy.passwordLabel}
          onChangeText={setPassword}
          secureTextEntry
          textContentType="password"
          value={password}
        />
        <Button
          busy={busy}
          disabled={!password}
          icon="trash-outline"
          onPress={confirmDeletion}
          title={copy.deleteButton}
          variant="danger"
        />
      </View>
    </SettingsScreenContent>
  </KeyboardAwareScrollView>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, backgroundColor: colors.background },
  warning: {
    gap: spacing.sm, padding: spacing.lg, borderWidth: 1, borderColor: '#F3CFCB',
    borderRadius: radii.lg, backgroundColor: colors.dangerSoft,
  },
  title: { ...type.heading, color: colors.danger },
  body: { ...type.body, color: colors.inkSoft, lineHeight: 22 },
  form: { gap: spacing.xs },
  heading: { ...type.overline, color: colors.muted, marginLeft: spacing.xs, marginBottom: spacing.sm },
});

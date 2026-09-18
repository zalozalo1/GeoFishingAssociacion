import { router, Stack } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';

import { SettingsGroup, SettingsRow, SettingsScreenContent } from '@/components/ui';
import { legalCopy } from '@/content/legal';
import { colors } from '@/constants/theme';
import { usePreference } from '@/stores/preferences-store';

export default function Legal() {
  const language = usePreference('language');
  const copy = legalCopy[language].legal;
  return <ScrollView contentContainerStyle={styles.scroll}>
    <SettingsScreenContent>
      <Stack.Screen options={{ title: copy.title }} />
      <SettingsGroup title={copy.information}>
        <SettingsRow
          description={copy.privacyDescription}
          icon="document-text-outline"
          label={copy.privacyLabel}
          onPress={() => router.push('/settings/privacy')}
        />
        <SettingsRow
          description={copy.deletionDescription}
          icon="person-remove-outline"
          label={copy.deletionLabel}
          last
          onPress={() => router.push('/settings/delete-account')}
        />
      </SettingsGroup>
      <SettingsGroup title={copy.community}>
        <SettingsRow
          description={copy.termsDescription}
          icon="people-outline"
          label={copy.termsLabel}
          last
          onPress={() => router.push('/settings/terms')}
        />
      </SettingsGroup>
    </SettingsScreenContent>
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, backgroundColor: colors.background },
});

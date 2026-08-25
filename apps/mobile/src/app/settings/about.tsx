import Constants from 'expo-constants';
import { Linking, ScrollView, StyleSheet } from 'react-native';

import { SettingsGroup, SettingsRow, SettingsScreenContent } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';

const WHATSAPP_NUMBER = '+995 595 20 38 20';
const WHATSAPP_URL = 'https://wa.me/995595203820';

export default function About() {
  const { t } = useTranslation();
  const version = Constants.expoConfig?.version ?? '1.0.0';
  const build = Constants.expoConfig?.runtimeVersion;

  return <ScrollView contentContainerStyle={styles.scroll}>
    <SettingsScreenContent>
      <SettingsGroup title={t('This build')}>
        <SettingsRow icon="pricetag-outline" label={t('Version')} last={!build} value={version} />
        {build ? <SettingsRow icon="construct-outline" label={t('Runtime')} last value={String(build)} /> : null}
      </SettingsGroup>

      <SettingsGroup title={t('Get in touch')}>
        <SettingsRow
          icon="logo-whatsapp"
          label={t('Contact me if you have questions on WhatsApp')}
          last
          onPress={() => void Linking.openURL(WHATSAPP_URL)}
          value={WHATSAPP_NUMBER}
        />
      </SettingsGroup>
    </SettingsScreenContent>
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, backgroundColor: colors.background },
});

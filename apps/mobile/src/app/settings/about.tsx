import Constants from 'expo-constants';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SettingsGroup, SettingsRow, SettingsScreenContent } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { apiUrl } from '@/services/api';

const SUPPORT_EMAIL = 'info@geofishing.ge';

/** Where the app is pointed. Worth showing: a test build talking to production looks identical. */
function apiHost(): string {
  try {
    return new URL(apiUrl('/')).host;
  } catch {
    return 'unknown';
  }
}

export default function About() {
  const { t } = useTranslation();
  const version = Constants.expoConfig?.version ?? '1.0.0';
  const build = Constants.expoConfig?.runtimeVersion;

  return <ScrollView contentContainerStyle={styles.scroll}>
    <SettingsScreenContent>
      <View style={styles.hero}>
        <View style={styles.heroBubble} />
        <Text style={styles.heroTitle}>{t('GeoFishing Associacion')}</Text>
        <Text style={styles.heroBody}>
          {t("A shared journal of the association's fishing: where members fished, what they used and how the day went.")}
        </Text>
      </View>

      <SettingsGroup title={t('This build')}>
        <SettingsRow icon="pricetag-outline" label={t('Version')} value={version} />
        <SettingsRow
          icon="server-outline"
          label={t('Connected to')}
          last={!build}
          value={apiHost()}
        />
        {build ? <SettingsRow icon="construct-outline" label={t('Runtime')} last value={String(build)} /> : null}
      </SettingsGroup>

      <SettingsGroup title={t('Get in touch')}>
        <SettingsRow
          description={t('Membership questions, or something wrong in the app')}
          icon="mail-outline"
          label={t('Email the association')}
          last
          onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)}
          value={SUPPORT_EMAIL}
        />
      </SettingsGroup>

      <Text style={styles.legal}>
        {t('Trips, photos and comments are visible to every approved member of the association. Location is recorded only for the spots you choose to save.')}
      </Text>
    </SettingsScreenContent>
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, backgroundColor: colors.background },
  hero: {
    borderRadius: radii.xl, backgroundColor: colors.navy, overflow: 'hidden',
    padding: spacing.xl, gap: spacing.sm,
  },
  heroBubble: {
    position: 'absolute', width: 190, height: 190, borderRadius: 95,
    backgroundColor: colors.primaryDark, right: -60, top: -80, opacity: 0.85,
  },
  heroTitle: { ...type.heading, color: colors.onDark },
  heroBody: { ...type.callout, color: colors.onDarkSoft },
  legal: { ...type.caption, color: colors.faint, marginTop: -spacing.md },
});

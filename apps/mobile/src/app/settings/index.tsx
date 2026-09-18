import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';

import {
  SettingsChoice,
  SettingsGroup,
  SettingsRow,
  SettingsScreenContent,
  type SegmentOption,
} from '@/components/ui';
import { colors, spacing, type } from '@/constants/theme';
import { legalCopy } from '@/content/legal';
import { LANGUAGE_OPTIONS, type TranslationKey } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';
import {
  usePreferencesStore,
  type ProfileView,
  type UnitSystem,
} from '@/stores/preferences-store';
import type { FishingMode } from '@/types/models';

const UNIT_OPTIONS: readonly (SegmentOption<UnitSystem> & { labelKey: TranslationKey })[] = [
  { value: 'metric', label: 'Metric', labelKey: 'Metric', icon: 'thermometer-outline' },
  { value: 'imperial', label: 'Imperial', labelKey: 'Imperial', icon: 'speedometer-outline' },
];

const MODE_OPTIONS: readonly (SegmentOption<FishingMode> & { labelKey: TranslationKey })[] = [
  { value: 'shore', label: 'Shore', labelKey: 'Shore', icon: 'walk-outline' },
  { value: 'boat', label: 'Boat', labelKey: 'Boat', icon: 'boat-outline' },
];

const VIEW_OPTIONS: readonly (SegmentOption<ProfileView> & { labelKey: TranslationKey })[] = [
  { value: 'grid', label: 'Photos', labelKey: 'Photos', icon: 'grid-outline' },
  { value: 'list', label: 'Posts', labelKey: 'Posts', icon: 'reorder-four-outline' },
];

export default function Settings() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const busy = useAuthStore((state) => state.busy);
  const preferences = usePreferencesStore();
  const legal = legalCopy[preferences.language];
  const [clearing, setClearing] = useState(false);

  if (!user) return null;

  const signOut = () => Alert.alert(
    t('Sign out?'),
    t('This device forgets your session and the journal cached on it. Your trips stay in the association journal.'),
    [
      { text: t('Stay signed in'), style: 'cancel' },
      {
        text: t('Sign out'),
        style: 'destructive',
        onPress: () => void logout().then(() => router.replace('/(auth)/login')),
      },
    ],
  );

  /**
   * Drop the cached copies of every photo and clip this device has downloaded.
   *
   * Nothing is lost: the originals live in the association's storage and are fetched
   * again on demand. This is the lever for a phone that is short of space, and for the
   * rare case of a stale image surviving a replacement.
   */
  const clearMediaCache = async () => {
    setClearing(true);
    const cleared = await Promise.all([
      Image.clearMemoryCache().catch(() => false),
      Image.clearDiskCache().catch(() => false),
    ]);
    setClearing(false);
    Alert.alert(
      t(cleared.every(Boolean) ? 'Cached media cleared' : 'Cache partly cleared'),
      t('Photos and clips download again the next time you open a trip.'),
    );
  };

  return <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
    <SettingsScreenContent>
      <SettingsGroup title={t('Profile')}>
        <SettingsRow
          description={t('Name, bio, profile picture and cover image')}
          icon="person-circle-outline"
          label={t('Edit profile')}
          onPress={() => router.push('/settings/profile')}
          tone="brand"
        />
        <SettingsRow
          icon="mail-outline"
          label={t('Email')}
          value={user.email}
        />
        <SettingsRow
          description={t(user.emailVerified ? 'Confirmed' : 'Not confirmed yet')}
          icon={user.role === 'admin' ? 'shield-checkmark-outline' : 'ribbon-outline'}
          label={t('Membership')}
          last
          value={user.role === 'admin'
            ? t('%{status} · admin', { status: t(user.status) })
            : t(user.status)}
        />
      </SettingsGroup>

      <SettingsGroup
        title={t('Preferences')}
      >
        <SettingsChoice
          description={t('App language on this device')}
          icon="language-outline"
          label={t('Language')}
          onChange={(value) => preferences.setPreference('language', value)}
          options={LANGUAGE_OPTIONS.map((option) => ({
            value: option.value,
            label: t(option.labelKey),
            icon: option.value === 'ka' ? 'text-outline' : 'language-outline',
          }))}
          value={preferences.language}
        />
        <SettingsChoice
          description={t('Temperature, wind and pressure across the journal')}
          icon="options-outline"
          label={t('Units')}
          onChange={(value) => preferences.setPreference('units', value)}
          options={UNIT_OPTIONS.map((option) => ({ ...option, label: t(option.labelKey) }))}
          value={preferences.units}
        />
        <SettingsChoice
          description={t('Pre-selected on a new trip; still changeable per trip')}
          icon="fish-outline"
          label={t('Usual fishing style')}
          onChange={(value) => preferences.setPreference('defaultFishingMode', value)}
          options={MODE_OPTIONS.map((option) => ({ ...option, label: t(option.labelKey) }))}
          value={preferences.defaultFishingMode}
        />
        <SettingsChoice
          description={t('Which view your profile opens on')}
          icon="albums-outline"
          label={t('Profile style')}
          last
          onChange={(value) => preferences.setPreference('profileView', value)}
          options={VIEW_OPTIONS.map((option) => ({ ...option, label: t(option.labelKey) }))}
          value={preferences.profileView}
        />
      </SettingsGroup>

      <SettingsGroup title={t('Account & storage')}>
        <SettingsRow
          busy={busy}
          description={t('Check your membership status with the association')}
          icon="refresh-outline"
          label={t('Refresh account')}
          onPress={() => void refreshProfile()}
        />
        <SettingsRow
          busy={clearing}
          description={t('Frees space; media downloads again when you need it')}
          icon="trash-bin-outline"
          label={t('Clear cached media')}
          onPress={() => void clearMediaCache()}
        />
        <SettingsRow
          description={legal.deletion.description}
          icon="person-remove-outline"
          label={legal.deletion.title}
          last
          onPress={() => router.push('/settings/delete-account')}
          tone="danger"
        />
      </SettingsGroup>

      <SettingsGroup title={t('About')}>
        <SettingsRow
          description={t('Version, licences and how to reach the association')}
          icon="information-circle-outline"
          label={t('About GeoFishing')}
          onPress={() => router.push('/settings/about')}
        />
        <SettingsRow
          description={legal.legal.privacyDescription}
          icon="document-text-outline"
          label={legal.legal.title}
          last
          onPress={() => router.push('/settings/legal')}
        />
      </SettingsGroup>

      <SettingsGroup title={t('Session')}>
        <SettingsRow
          description={t("Clears this device's session and cached journal")}
          icon="log-out-outline"
          label={t('Sign out')}
          last
          onPress={signOut}
          tone="danger"
        />
      </SettingsGroup>

      <Text style={styles.footer}>{t('Signed in as %{email}', { email: user.email })}</Text>
    </SettingsScreenContent>
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, backgroundColor: colors.background },
  footer: {
    ...type.caption, color: colors.faint, textAlign: 'center', marginTop: -spacing.md,
  },
});

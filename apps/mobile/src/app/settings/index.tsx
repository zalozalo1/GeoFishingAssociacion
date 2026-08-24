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
import { useAuthStore } from '@/stores/auth-store';
import {
  usePreferencesStore,
  type ProfileView,
  type UnitSystem,
} from '@/stores/preferences-store';
import type { FishingMode } from '@/types/models';

const UNIT_OPTIONS: readonly SegmentOption<UnitSystem>[] = [
  { value: 'metric', label: 'Metric', icon: 'thermometer-outline' },
  { value: 'imperial', label: 'Imperial', icon: 'speedometer-outline' },
];

const MODE_OPTIONS: readonly SegmentOption<FishingMode>[] = [
  { value: 'shore', label: 'Shore', icon: 'walk-outline' },
  { value: 'boat', label: 'Boat', icon: 'boat-outline' },
];

const VIEW_OPTIONS: readonly SegmentOption<ProfileView>[] = [
  { value: 'grid', label: 'Photos', icon: 'grid-outline' },
  { value: 'list', label: 'Posts', icon: 'reorder-four-outline' },
];

export default function Settings() {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const busy = useAuthStore((state) => state.busy);
  const preferences = usePreferencesStore();
  const [clearing, setClearing] = useState(false);

  if (!user) return null;

  const signOut = () => Alert.alert(
    'Sign out?',
    'This device forgets your session and the journal cached on it. Your trips stay in the association journal.',
    [
      { text: 'Stay signed in', style: 'cancel' },
      {
        text: 'Sign out',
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
      cleared.every(Boolean) ? 'Cached media cleared' : 'Cache partly cleared',
      'Photos and clips download again the next time you open a trip.',
    );
  };

  return <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
    <SettingsScreenContent>
      <SettingsGroup title="Profile">
        <SettingsRow
          description="Name, bio, profile picture and cover image"
          icon="person-circle-outline"
          label="Edit profile"
          onPress={() => router.push('/settings/profile')}
          tone="brand"
        />
        <SettingsRow
          description="How the association reaches you"
          icon="mail-outline"
          label="Email"
          value={user.email}
        />
        <SettingsRow
          description={user.emailVerified ? 'Confirmed' : 'Not confirmed yet'}
          icon={user.role === 'admin' ? 'shield-checkmark-outline' : 'ribbon-outline'}
          label="Membership"
          last
          value={user.role === 'admin' ? `${user.status} · admin` : user.status}
        />
      </SettingsGroup>

      <SettingsGroup
        hint="Stored on this device. They change how trips read here, never what is saved."
        title="Preferences"
      >
        <SettingsChoice
          description="Temperature, wind and pressure across the journal"
          icon="options-outline"
          label="Units"
          onChange={(value) => preferences.setPreference('units', value)}
          options={UNIT_OPTIONS}
          value={preferences.units}
        />
        <SettingsChoice
          description="Pre-selected on a new trip; still changeable per trip"
          icon="fish-outline"
          label="Usual fishing style"
          onChange={(value) => preferences.setPreference('defaultFishingMode', value)}
          options={MODE_OPTIONS}
          value={preferences.defaultFishingMode}
        />
        <SettingsChoice
          description="Which view your profile opens on"
          icon="albums-outline"
          label="Profile view"
          last
          onChange={(value) => preferences.setPreference('profileView', value)}
          options={VIEW_OPTIONS}
          value={preferences.profileView}
        />
      </SettingsGroup>

      <SettingsGroup title="Account & storage">
        <SettingsRow
          busy={busy}
          description="Check your membership status with the association"
          icon="refresh-outline"
          label="Refresh account"
          onPress={() => void refreshProfile()}
        />
        <SettingsRow
          busy={clearing}
          description="Frees space; media downloads again when you need it"
          icon="trash-bin-outline"
          label="Clear cached media"
          last
          onPress={() => void clearMediaCache()}
        />
      </SettingsGroup>

      <SettingsGroup title="About">
        <SettingsRow
          description="Version, licences and how to reach the association"
          icon="information-circle-outline"
          label="About GeoFishing"
          last
          onPress={() => router.push('/settings/about')}
        />
      </SettingsGroup>

      <SettingsGroup title="Session">
        <SettingsRow
          description="Clears this device's session and cached journal"
          icon="log-out-outline"
          label="Sign out"
          last
          onPress={signOut}
          tone="danger"
        />
      </SettingsGroup>

      <Text style={styles.footer}>Signed in as {user.email}</Text>
    </SettingsScreenContent>
  </ScrollView>;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, backgroundColor: colors.background },
  footer: {
    ...type.caption, color: colors.faint, textAlign: 'center', marginTop: -spacing.md,
  },
});

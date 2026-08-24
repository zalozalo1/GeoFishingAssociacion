import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ProfileHeader } from '@/components/profile-header';
import {
  BottomSheet,
  Button,
  Field,
  SettingsGroup,
  SettingsRow,
  SettingsScreenContent,
  SheetAction,
} from '@/components/ui';
import { colors, spacing, type } from '@/constants/theme';
import { MediaPickError, pickProfileImageDraft } from '@/services/media';
import { MAX_BIO_LENGTH } from '@/services/profile-api';
import { useAuthStore } from '@/stores/auth-store';
import type { ProfileImageKind } from '@/types/models';

const MAX_NAME_LENGTH = 100;

const SLOT_LABEL: Record<ProfileImageKind, string> = {
  avatar: 'Profile picture',
  cover: 'Cover image',
};

export default function EditProfile() {
  const user = useAuthStore((state) => state.user);
  const saveProfile = useAuthStore((state) => state.saveProfile);
  const saveProfileImage = useAuthStore((state) => state.saveProfileImage);
  const removeProfileImage = useAuthStore((state) => state.removeProfileImage);
  const busy = useAuthStore((state) => state.busy);

  const [name, setName] = useState(user?.name ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [slot, setSlot] = useState<ProfileImageKind | null>(null);

  if (!user) return null;

  const trimmedName = name.trim();
  const trimmedBio = bio.trim();
  const nameError = trimmedName ? undefined : 'Your name cannot be empty';
  // Only what actually changed is sent, so a save is a no-op rather than a write when a
  // member opens the screen, reads it and leaves.
  const changed = trimmedName !== user.name || trimmedBio !== user.bio;

  const save = async () => {
    if (nameError) return;
    try {
      await saveProfile({
        ...(trimmedName === user.name ? {} : { name: trimmedName }),
        ...(trimmedBio === user.bio ? {} : { bio: trimmedBio }),
      });
      router.back();
    } catch (error) {
      Alert.alert('Could not save', error instanceof Error ? error.message : 'Please try again.');
    }
  };

  const pickImage = async (kind: ProfileImageKind, source: 'camera' | 'library') => {
    setSlot(null);
    try {
      const draft = await pickProfileImageDraft(kind, source);
      if (!draft) return;
      await saveProfileImage(kind, draft);
    } catch (error) {
      Alert.alert(
        `Could not update your ${SLOT_LABEL[kind].toLowerCase()}`,
        error instanceof MediaPickError || error instanceof Error
          ? error.message
          : 'Please try again.',
      );
    }
  };

  const removeImage = (kind: ProfileImageKind) => {
    setSlot(null);
    Alert.alert(
      `Remove your ${SLOT_LABEL[kind].toLowerCase()}?`,
      kind === 'avatar'
        ? 'Members will see your initials instead.'
        : 'The default cover comes back in its place.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => void removeProfileImage(kind).catch((error: unknown) => Alert.alert(
            'Could not remove it',
            error instanceof Error ? error.message : 'Please try again.',
          )),
        },
      ],
    );
  };

  return <KeyboardAvoidingView
    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    style={styles.flex}
  >
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      {/* The same header the profile tab draws, so a change is judged where it lands
          rather than in a preview that flatters it. */}
      <ProfileHeader onEditPhoto={() => setSlot('avatar')} user={user} />

      <SettingsScreenContent>
        <SettingsGroup hint="Shown wherever you appear in the association journal." title="Images">
          <SettingsRow
            busy={busy}
            description={user.avatar ? 'Tap to replace or remove' : 'Members see your initials'}
            icon="person-circle-outline"
            label={SLOT_LABEL.avatar}
            onPress={() => setSlot('avatar')}
            tone="brand"
            value={user.avatar ? 'Set' : 'Not set'}
          />
          <SettingsRow
            busy={busy}
            description={user.cover ? 'Tap to replace or remove' : 'The club cover is used'}
            icon="image-outline"
            label={SLOT_LABEL.cover}
            last
            onPress={() => setSlot('cover')}
            tone="brand"
            value={user.cover ? 'Set' : 'Not set'}
          />
        </SettingsGroup>

        <View style={styles.form}>
          <Text style={styles.formTitle}>About you</Text>
          <Field
            autoCapitalize="words"
            error={name.length > 0 ? nameError : undefined}
            hint="How the association journal names you on every trip"
            icon="person-outline"
            label="Display name"
            maxLength={MAX_NAME_LENGTH}
            onChangeText={setName}
            showCount
            value={name}
          />
          <Field
            hint="A line or two about the fishing you do"
            label="Bio"
            maxLength={MAX_BIO_LENGTH}
            multiline
            onChangeText={setBio}
            placeholder="Feeder angler. Mostly the Mtkvari, early mornings."
            showCount
            value={bio}
          />
          <Button
            busy={busy}
            disabled={Boolean(nameError) || !changed}
            icon="checkmark"
            onPress={() => void save()}
            title={changed ? 'Save changes' : 'Saved'}
          />
        </View>
      </SettingsScreenContent>
    </ScrollView>

    <BottomSheet
      onClose={() => setSlot(null)}
      subtitle={slot === 'cover'
        ? 'A wide image sits behind your name'
        : 'A square image, shown wherever you are named'}
      title={slot ? SLOT_LABEL[slot] : ''}
      visible={slot !== null}
    >
      <SheetAction
        description="Frame it as you take it"
        icon="camera-outline"
        label="Take a photo"
        onPress={() => { if (slot) void pickImage(slot, 'camera'); }}
      />
      <SheetAction
        description="Crop it to fit before it uploads"
        icon="images-outline"
        label="Choose from library"
        onPress={() => { if (slot) void pickImage(slot, 'library'); }}
      />
      {slot && user[slot] ? <SheetAction
        description={slot === 'avatar' ? 'Go back to your initials' : 'Go back to the club cover'}
        icon="trash-outline"
        label="Remove current image"
        tone="danger"
        onPress={() => removeImage(slot)}
      /> : null}
    </BottomSheet>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1, backgroundColor: colors.background, paddingBottom: spacing.xl },
  form: { gap: spacing.xs },
  formTitle: { ...type.overline, color: colors.muted, marginLeft: spacing.xs, marginBottom: spacing.sm },
});

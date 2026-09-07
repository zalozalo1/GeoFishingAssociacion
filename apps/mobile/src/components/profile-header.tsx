import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { AuthenticatedAvatar } from '@/components/authenticated-avatar';
import { AuthenticatedImage } from '@/components/authenticated-image';
import { Badge, IconButton } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import type { User } from '@/types/models';

/** How much of the avatar hangs below the cover. Half of it, so the circle straddles the seam. */
const AVATAR_SIZE = 96;
const COVER_HEIGHT = 172;
/** A bio longer than this is clamped until tapped, so the grid stays above the fold. */
const BIO_PREVIEW_LINES = 3;

/**
 * The identity block at the top of a member's profile.
 *
 * Cover, then face, then name: the order a social profile is read in, with the avatar
 * overlapping the seam so the two images read as one header rather than two stacked bands.
 * Both images have a drawn fallback -- the association's own colours, and the member's
 * initials tint -- so a profile with nothing uploaded still looks finished rather than
 * broken, and there is no empty grey box inviting an upload the member may not want.
 */
export function ProfileHeader({ user, onOpenSettings, onEditPhoto, style }: {
  user: User;
  /** Omitted on someone else's profile, where there is nothing to configure. */
  onOpenSettings?: () => void;
  /** Omitted likewise: only the member themselves can change their pictures. */
  onEditPhoto?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  const [bioExpanded, setBioExpanded] = useState(false);
  const bio = user.bio.trim();

  return <View style={style}>
    <View style={styles.cover}>
      {user.cover
        ? <AuthenticatedImage
          accessibilityLabel={t('%{name} cover image', { name: user.name })}
          ownerId={user.id}
          photoId={user.cover.mediaId}
          style={StyleSheet.absoluteFill}
          version={user.cover.version}
        />
        : <CoverFallback />}
      {/* The scrim is drawn over both states: it is what keeps a white settings glyph
          legible on a bright photo without dimming the whole image. */}
      <View style={styles.coverScrim} />
      {onOpenSettings ? <IconButton
        color={colors.white}
        icon="settings-outline"
        label={t('Settings')}
        onPress={onOpenSettings}
        style={styles.settingsButton}
        tone="plain"
      /> : null}
    </View>

    <View style={styles.identity}>
      <Pressable
        accessibilityHint={onEditPhoto ? t('Opens your profile images') : undefined}
        accessibilityLabel={t('%{name} profile picture', { name: user.name })}
        accessibilityRole={onEditPhoto ? 'button' : 'image'}
        disabled={!onEditPhoto}
        onPress={onEditPhoto}
        style={({ pressed }) => [styles.avatarWrap, pressed && styles.pressed]}
      >
        <AuthenticatedAvatar
          image={user.avatar}
          name={user.name}
          ownerId={user.id}
          ring
          size={AVATAR_SIZE}
        />
        {onEditPhoto ? <View style={styles.avatarBadge}>
          <Ionicons color={colors.white} name="camera" size={13} />
        </View> : null}
      </Pressable>

      <Text numberOfLines={1} style={styles.name}>{user.name}</Text>
      <Text numberOfLines={1} style={styles.email}>{user.email}</Text>

      <View style={styles.badges}>
        <Badge tone={user.status === 'active' ? 'success' : 'accent'}>{t(user.status)}</Badge>
        {user.role === 'admin' ? <Badge tone="brand">{t('admin')}</Badge> : null}
      </View>

      {bio ? <Pressable
        accessibilityLabel={t('Biography: %{bio}', { bio })}
        accessibilityRole="button"
        onPress={() => setBioExpanded((expanded) => !expanded)}
      >
        <Text
          numberOfLines={bioExpanded ? undefined : BIO_PREVIEW_LINES}
          style={styles.bio}
        >{bio}</Text>
      </Pressable> : null}
    </View>
  </View>;
}

/**
 * The cover a member has not replaced yet.
 *
 * Deliberately a composition rather than a flat fill: it carries the association's teal
 * over navy, so an untouched profile still belongs to this app rather than looking like a
 * placeholder waiting to be dismissed.
 */
function CoverFallback() {
  return <View style={styles.coverFallback}>
    <View style={styles.coverBubble} />
    <View style={styles.coverBubbleSmall} />
    <Ionicons color={colors.onDarkSoft} name="fish-outline" size={26} style={styles.coverGlyph} />
  </View>;
}

const styles = StyleSheet.create({
  cover: { height: COVER_HEIGHT, backgroundColor: colors.navy, overflow: 'hidden' },
  coverFallback: { ...StyleSheet.absoluteFill, backgroundColor: colors.navy },
  coverBubble: {
    position: 'absolute', width: 260, height: 260, borderRadius: 130,
    backgroundColor: colors.primaryDark, right: -70, top: -120, opacity: 0.85,
  },
  coverBubbleSmall: {
    position: 'absolute', width: 120, height: 120, borderRadius: 60,
    backgroundColor: colors.primary, left: -30, bottom: -56, opacity: 0.5,
  },
  coverGlyph: { position: 'absolute', left: spacing.lg, bottom: spacing.lg, opacity: 0.5 },
  coverScrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrimSoft },
  settingsButton: { position: 'absolute', right: spacing.sm, top: spacing.sm },
  identity: {
    alignItems: 'center', paddingHorizontal: spacing.lg, gap: 3,
    marginTop: -(AVATAR_SIZE / 2),
  },
  avatarWrap: { marginBottom: spacing.sm },
  pressed: { opacity: 0.85 },
  avatarBadge: {
    position: 'absolute', right: -2, bottom: -2,
    width: 30, height: 30, borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.primary, borderWidth: 2, borderColor: colors.background,
  },
  name: { ...type.title, color: colors.ink, textAlign: 'center' },
  email: { ...type.callout, color: colors.muted },
  badges: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  bio: {
    ...type.body, color: colors.inkSoft, textAlign: 'center',
    marginTop: spacing.md, paddingHorizontal: spacing.sm, borderRadius: radii.xs,
  },
});

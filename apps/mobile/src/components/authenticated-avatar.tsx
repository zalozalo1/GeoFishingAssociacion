import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AuthenticatedImage } from '@/components/authenticated-image';
import { Avatar } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import type { Author, ProfileImage } from '@/types/models';

/**
 * A member's face wherever they are named.
 *
 * Falls back to the initials `Avatar` -- which gives each member a stable tint -- so the
 * two states share one shape, one size and one call site. The initials are drawn behind
 * the photo rather than instead of it, so a slow or failed image load leaves a member's
 * own colours in place instead of a hole in the layout.
 */
export function AuthenticatedAvatar({ name, ownerId, image, size = 42, ring = false, style }: {
  name: string;
  ownerId: string;
  image: ProfileImage | null;
  size?: number;
  ring?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  if (!image) return <Avatar name={name} ring={ring} size={size} style={style} />;

  return <View
    accessibilityLabel={t('%{name} profile picture', { name })}
    style={[
      styles.frame,
      { width: size, height: size, borderRadius: size / 2 },
      ring && { borderWidth: Math.max(2, Math.round(size * 0.06)), borderColor: colors.white },
      style,
    ]}
  >
    <Avatar name={name} size={size} style={StyleSheet.absoluteFill} />
    <AuthenticatedImage
      accessibilityLabel=""
      ownerId={ownerId}
      photoId={image.mediaId}
      style={StyleSheet.absoluteFill}
      version={image.version}
    />
  </View>;
}

/** The same avatar, addressed by the author record shared content already carries. */
export function AuthorAvatar({ author, size, ring, style }: {
  author: Author;
  size?: number;
  ring?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return <AuthenticatedAvatar
    image={author.avatar}
    name={author.name}
    ownerId={author.id}
    ring={ring}
    size={size}
    style={style}
  />;
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: colors.surfaceSunken },
});

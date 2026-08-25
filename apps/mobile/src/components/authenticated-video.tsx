import { Ionicons } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { apiUrl } from '@/services/api';
import { getAccessTokenSnapshot, subscribeToAccessToken } from '@/services/token-storage';

interface AuthenticatedVideoProps {
  accessibilityLabel: string;
  photoId: string;
  /** `true` mounts a player with controls; `false` shows only the poster and a play badge. */
  playable?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * A trip video, fetched through the same authenticated media endpoint as the photos.
 *
 * Playback stays opt-in. A player is a real resource -- a decoder, a surface and a network
 * reader -- so a list that mounted one per card would stutter long before it ran out of
 * memory. Until the member taps, this renders a still placeholder and nothing else; the
 * tap is what creates the player, and leaving the screen unmounts it again.
 */
export function AuthenticatedVideo({ accessibilityLabel, photoId, playable = true, style }: AuthenticatedVideoProps) {
  const [started, setStarted] = useState(false);
  if (!playable || !started) {
    return <VideoPoster
      accessibilityLabel={accessibilityLabel}
      onPress={playable ? () => setStarted(true) : undefined}
      style={style}
    />;
  }
  return <VideoStage accessibilityLabel={accessibilityLabel} photoId={photoId} style={style} />;
}

function VideoStage({ accessibilityLabel, photoId, style }: {
  accessibilityLabel: string;
  photoId: string;
  style?: StyleProp<ViewStyle>;
}) {
  const token = useSyncExternalStore(subscribeToAccessToken, getAccessTokenSnapshot, getAccessTokenSnapshot);
  // Media bytes are behind the same bearer-token endpoint as the photos, and `expo-video`
  // sends the headers with its own request rather than through a signed URL.
  const source = useMemo(() => (token ? {
    uri: apiUrl(`/api/v1/photos/${encodeURIComponent(photoId)}/content`),
    headers: { Authorization: `Bearer ${token}` },
    contentType: 'progressive' as const,
  } : null), [photoId, token]);

  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
    instance.play();
  });

  if (!source) return <VideoPoster accessibilityLabel={accessibilityLabel} style={style} />;
  return <VideoView
    accessibilityLabel={accessibilityLabel}
    contentFit="contain"
    fullscreenOptions={{ enable: true }}
    nativeControls
    player={player}
    style={[styles.stage, style]}
  />;
}

function VideoPoster({ accessibilityLabel, onPress, style }: {
  accessibilityLabel: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  const content = <View style={styles.posterInner}>
    <View style={styles.playBadge}><Ionicons color={colors.white} name="play" size={26} /></View>
    <Text style={styles.posterText}>{t('Video')}</Text>
  </View>;

  if (!onPress) {
    return <View accessibilityLabel={accessibilityLabel} style={[styles.poster, style]}>{content}</View>;
  }
  return <Pressable
    accessibilityHint={t('Plays this video')}
    accessibilityLabel={accessibilityLabel}
    accessibilityRole="button"
    onPress={onPress}
    style={({ pressed }) => [styles.poster, pressed && styles.pressed, style]}
  >
    {content}
  </Pressable>;
}

const styles = StyleSheet.create({
  stage: { backgroundColor: colors.navyDeep },
  poster: { backgroundColor: colors.navyDeep, alignItems: 'center', justifyContent: 'center' },
  posterInner: { alignItems: 'center', gap: spacing.sm },
  playBadge: {
    width: 62, height: 62, borderRadius: 31, backgroundColor: colors.scrimSoft,
    borderWidth: 2, borderColor: colors.onDarkSoft, alignItems: 'center', justifyContent: 'center',
  },
  posterText: { ...type.caption, fontWeight: '700', color: colors.onDarkSoft },
  pressed: { opacity: 0.85 },
});

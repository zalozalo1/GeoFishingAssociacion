import Ionicons from '@expo/vector-icons/Ionicons';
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
  /** `true` enables playback after a tap; `false` renders a paused authenticated preview. */
  playable?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * A trip video, fetched through the same authenticated media endpoint as the photos.
 *
 * Playback stays opt-in. Feed cards use a paused player so the first real frame is visible
 * without playing sound or motion; detail screens create the controlled player only after
 * the member taps.
 */
export function AuthenticatedVideo({ accessibilityLabel, photoId, playable = true, style }: AuthenticatedVideoProps) {
  const [started, setStarted] = useState(false);
  if (!playable) {
    return <VideoPreview accessibilityLabel={accessibilityLabel} photoId={photoId} style={style} />;
  }
  if (!started) {
    return <VideoPoster
      accessibilityLabel={accessibilityLabel}
      onPress={() => setStarted(true)}
      style={style}
    />;
  }
  return <VideoStage accessibilityLabel={accessibilityLabel} photoId={photoId} style={style} />;
}

function useAuthenticatedVideoSource(photoId: string) {
  const token = useSyncExternalStore(subscribeToAccessToken, getAccessTokenSnapshot, getAccessTokenSnapshot);
  return useMemo(() => (token ? {
    uri: apiUrl(`/api/v1/photos/${encodeURIComponent(photoId)}/content`),
    headers: { Authorization: `Bearer ${token}` },
    contentType: 'progressive' as const,
  } : null), [photoId, token]);
}

function VideoPreview({ accessibilityLabel, photoId, style }: {
  accessibilityLabel: string;
  photoId: string;
  style?: StyleProp<ViewStyle>;
}) {
  const source = useAuthenticatedVideoSource(photoId);
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
    instance.muted = true;
    instance.pause();
  });

  if (!source) return <VideoPoster accessibilityLabel={accessibilityLabel} style={style} />;
  return <View accessibilityLabel={accessibilityLabel} style={[styles.poster, style]}>
    <VideoView
      contentFit="contain"
      nativeControls={false}
      player={player}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      surfaceType="textureView"
    />
    <View pointerEvents="none" style={styles.previewOverlay}>
      <View style={styles.previewPlayBadge}><Ionicons color={colors.white} name="play" size={21} /></View>
    </View>
  </View>;
}

function VideoStage({ accessibilityLabel, photoId, style }: {
  accessibilityLabel: string;
  photoId: string;
  style?: StyleProp<ViewStyle>;
}) {
  // Media bytes are behind the same bearer-token endpoint as the photos, and `expo-video`
  // sends the headers with its own request rather than through a signed URL.
  const source = useAuthenticatedVideoSource(photoId);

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
  previewOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewPlayBadge: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: colors.scrimSoft,
    borderWidth: 1, borderColor: colors.onDarkSoft, alignItems: 'center', justifyContent: 'center',
  },
  pressed: { opacity: 0.85 },
});

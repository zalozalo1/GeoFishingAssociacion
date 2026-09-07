import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthenticatedAvatar } from '@/components/authenticated-avatar';
import { FloatingActionButton } from '@/components/ui';
import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';

const fishingScene = require('../../../assets/images/home-fishing-scene-transparent.webp');

export default function Home() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const { width } = useWindowDimensions();
  const wide = width >= layout.breakpoint.md;

  if (!user) return null;

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <View style={styles.content}>
      <View style={styles.topbar}>
        <View style={styles.topbarCopy}>
          <Text style={styles.greeting}>საღამომშვიდობისა</Text>
          <Text numberOfLines={1} style={styles.name}>{user.name.split(' ')[0]}</Text>
        </View>
        <Pressable
          accessibilityHint={t('Opens your profile')}
          accessibilityLabel={t('Your profile')}
          accessibilityRole="button"
          hitSlop={spacing.sm}
          onPress={() => router.push('/(tabs)/profile')}
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <View style={[styles.avatarFrame, shadow.sm]}>
            <AuthenticatedAvatar image={user.avatar} name={user.name} ownerId={user.id} size={46} />
          </View>
        </Pressable>
      </View>

      <View style={styles.artworkFrame}>
        <View pointerEvents="none" style={styles.artworkWash} />
        <Image
          contentFit="contain"
          contentPosition="bottom left"
          source={fishingScene}
          style={[styles.artwork, wide && styles.artworkWide]}
        />
      </View>

    </View>

    <View pointerEvents="box-none" style={styles.fabWrap}>
      <FloatingActionButton
        accessibilityHint={t('Saves a completed fishing trip to your journal')}
        icon="add"
        label={t('Log a fishing trip')}
        onPress={() => router.push('/trip/log')}
      />
    </View>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.white },
  content: {
    flex: 1,
    width: '100%',
    maxWidth: layout.maxWidth,
    alignSelf: 'center',
    paddingTop: spacing.xl,
  },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
  },
  topbarCopy: { flex: 1, gap: 1 },
  greeting: { ...type.callout, color: colors.muted },
  name: { ...type.display, color: colors.ink },
  avatarFrame: {
    padding: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.primaryFaint,
    borderWidth: 1,
    borderColor: colors.primarySoft,
  },
  pressed: { opacity: 0.8 },
  artworkFrame: {
    flex: 1,
    minHeight: 0,
    marginTop: spacing.lg,
    alignItems: 'flex-start',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  artworkWash: {
    position: 'absolute',
    left: '-42%',
    bottom: '-16%',
    width: '148%',
    height: '72%',
    borderRadius: radii.pill,
    backgroundColor: colors.primaryFaint,
    opacity: 0.72,
    transform: [{ rotate: '-7deg' }],
  },
  artwork: {
    width: '142%',
    maxHeight: '100%',
    aspectRatio: 1.5,
    marginLeft: '-21%',
    marginBottom: spacing.xs,
  },
  artworkWide: { width: '100%', marginLeft: 0 },
  fabWrap: { position: 'absolute', right: spacing.lg, bottom: spacing.lg },
});

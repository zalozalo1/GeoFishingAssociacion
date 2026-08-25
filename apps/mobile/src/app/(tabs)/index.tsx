import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import {
  ImageBackground,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthenticatedAvatar } from '@/components/authenticated-avatar';
import { AuthenticatedImage } from '@/components/authenticated-image';
import {
  Chip,
  ErrorState,
  InlineError,
  SectionHeader,
  Skeleton,
  StatTile,
} from '@/components/ui';
import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';
import { useJournalOverviewQuery } from '@/hooks/use-trips';
import { countLabel, type TranslationKey } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';
import { relativeTime, shortDate } from '@/utils/format';

const hero = require('../../../assets/images/fisherman-hero.jpg');

function greeting(): TranslationKey {
  const hour = new Date().getHours();
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function daysSince(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

export default function Home() {
  const { language, t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const overview = useJournalOverviewQuery(Boolean(user));
  const { width } = useWindowDimensions();
  const wide = width >= layout.breakpoint.md;

  if (!user) return null;
  if (overview.isError && !overview.data) return <SafeAreaView style={styles.safe}>
    <ErrorState body={overview.error.message} onRetry={() => void overview.refetch()} />
  </SafeAreaView>;

  const recent = overview.data?.recentTrip ?? null;

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl
        refreshing={overview.isRefetching}
        onRefresh={() => void overview.refetch()}
        tintColor={colors.primary}
      />}
      showsVerticalScrollIndicator={false}
    >
      {overview.isError ? <InlineError body={overview.error.message} onRetry={() => void overview.refetch()} /> : null}

      <View style={styles.topbar}>
        <View style={styles.topbarCopy}>
          <Text style={styles.greeting}>{t(greeting())}</Text>
          <Text numberOfLines={1} style={styles.name}>{user.name.split(' ')[0]}</Text>
        </View>
        <Pressable
          accessibilityHint={t('Opens your profile')}
          accessibilityLabel={t('Your profile')}
          accessibilityRole="button"
          onPress={() => router.push('/(tabs)/profile')}
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <AuthenticatedAvatar image={user.avatar} name={user.name} ownerId={user.id} size={46} />
        </Pressable>
      </View>

      <Pressable
        accessibilityHint={t('Saves a completed fishing trip to your journal')}
        accessibilityLabel={t('Log a fishing trip')}
        accessibilityRole="button"
        onPress={() => router.push('/trip/log')}
        style={({ pressed }) => [pressed && styles.pressedCard]}
      >
        <ImageBackground
          imageStyle={styles.heroImage}
          source={hero}
          style={[styles.hero, wide && styles.heroWide, shadow.md]}
        >
          <View style={styles.scrim} />
          <View style={styles.heroCopy}>
            <Text style={styles.heroEyebrow}>{t('Your journal')}</Text>
            <Text style={styles.heroTitle}>{t('Log a fishing trip')}</Text>
            <Text style={styles.heroBody}>{t('The place, the conditions, the setup and the story — kept together.')}</Text>
          </View>
          <View style={styles.heroButton}>
            <Ionicons color={colors.white} name="add" size={26} />
          </View>
        </ImageBackground>
      </Pressable>

      <SectionHeader hint={t('Saved to your account')} title={t('Your season')} style={styles.sectionSpaced} />
      {overview.isPending ? <View style={styles.stats}>
        {[0, 1].map((tile) => <Skeleton height={108} key={tile} radius={radii.lg} style={styles.statSkeleton} />)}
      </View> : <View style={styles.stats}>
        <StatTile icon="map-outline" label={t('trips saved')} value={overview.data.totalTrips} />
        <StatTile
          icon="time-outline"
          label={t(recent ? 'days since your last trip' : 'no trips yet')}
          tone="accent"
          value={recent ? daysSince(recent.startedAt) : '—'}
        />
      </View>}

      <SectionHeader
        hint={recent ? shortDate(recent.startedAt, language) : undefined}
        title={t('Latest trip')}
        style={styles.sectionSpaced}
      />
      {overview.isPending ? <Skeleton height={104} radius={radii.lg} />
        : recent ? <Pressable
          accessibilityHint={t('Opens the trip')}
          accessibilityLabel={t('Latest trip at %{spot}', { spot: recent.spotName })}
          accessibilityRole="button"
          onPress={() => router.push(`/trip/${recent.id}`)}
          style={({ pressed }) => [styles.recent, shadow.sm, pressed && styles.pressedCard]}
        >
          {recent.coverPhotoId && recent.coverMediaKind === 'image'
            ? <AuthenticatedImage
              accessibilityLabel=""
              ownerId={recent.userId}
              photoId={recent.coverPhotoId}
              style={styles.recentPhoto}
              version={recent.updatedAt}
            />
            : <View style={[styles.recentPhoto, styles.recentPhotoEmpty]}>
              <Ionicons
                color={colors.primary}
                name={recent.coverPhotoId ? 'videocam-outline' : 'fish-outline'}
                size={26}
              />
            </View>}
          <View style={styles.recentCopy}>
            <Text numberOfLines={1} style={styles.recentTitle}>{recent.spotName}</Text>
            <Text style={styles.recentMeta}>{relativeTime(recent.startedAt, language)}</Text>
            <View style={styles.recentChips}>
              <Chip icon={recent.fishingMode === 'boat' ? 'boat-outline' : 'walk-outline'}>{t(recent.fishingMode === 'boat' ? 'Boat' : 'Shore')}</Chip>
              {recent.photoCount ? <Chip icon="images-outline" tone="brand">{countLabel(recent.photoCount, 'item', language)}</Chip> : null}
            </View>
          </View>
          <Ionicons color={colors.faint} name="chevron-forward" size={20} />
        </Pressable> : <View style={styles.emptyRecent}>
          <Text style={styles.emptyTitle}>{t('No trips yet')}</Text>
          <Text style={styles.emptyBody}>{t('Your first saved trip appears here, and on the club journal.')}</Text>
        </View>}

      <View style={[styles.shortcuts, wide && styles.shortcutsWide]}>
        <Shortcut
          body={t("Every member's trips, newest first")}
          icon="book-outline"
          onPress={() => router.push('/(tabs)/trips')}
          title={t('Club journal')}
        />
        <Shortcut
          body={t('Where the club has been fishing')}
          icon="map-outline"
          onPress={() => router.push('/(tabs)/map')}
          title={t('Spot map')}
        />
      </View>
    </ScrollView>
  </SafeAreaView>;
}

function Shortcut({ icon, title, body, onPress }: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  onPress: () => void;
}) {
  return <Pressable
    accessibilityLabel={title}
    accessibilityRole="button"
    onPress={onPress}
    style={({ pressed }) => [styles.shortcut, pressed && styles.pressedCard]}
  >
    <View style={styles.shortcutIcon}><Ionicons color={colors.primaryDark} name={icon} size={20} /></View>
    <View style={styles.shortcutCopy}>
      <Text style={styles.shortcutTitle}>{title}</Text>
      <Text numberOfLines={2} style={styles.shortcutBody}>{body}</Text>
    </View>
    <Ionicons color={colors.faint} name="chevron-forward" size={18} />
  </Pressable>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    padding: spacing.lg, paddingBottom: spacing.huge, gap: spacing.md,
  },
  topbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  topbarCopy: { flex: 1, gap: 1 },
  greeting: { ...type.callout, color: colors.muted },
  name: { ...type.display, color: colors.ink },
  pressed: { opacity: 0.8 },
  pressedCard: { opacity: 0.94, transform: [{ scale: 0.99 }] },
  hero: { minHeight: 196, borderRadius: radii.xl, overflow: 'hidden', justifyContent: 'flex-end' },
  heroWide: { minHeight: 244 },
  heroImage: { borderRadius: radii.xl },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5, 36, 48, 0.5)' },
  heroCopy: { padding: spacing.xl, paddingRight: 96, gap: 3 },
  heroEyebrow: { ...type.overline, color: '#A9DED6' },
  heroTitle: { ...type.title, color: colors.white },
  heroBody: { ...type.callout, color: '#DCEDEA' },
  heroButton: {
    position: 'absolute', right: spacing.xl, bottom: spacing.xl, width: 54, height: 54, borderRadius: 27,
    backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center',
  },
  sectionSpaced: { marginTop: spacing.md, marginBottom: 0 },
  stats: { flexDirection: 'row', gap: spacing.sm },
  statSkeleton: { flex: 1 },
  recent: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md,
    borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderSoft,
  },
  recentPhoto: { width: 72, height: 72, borderRadius: radii.md, backgroundColor: colors.surfaceSunken },
  recentPhotoEmpty: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryFaint },
  recentCopy: { flex: 1, gap: 4 },
  recentTitle: { ...type.subhead, color: colors.ink },
  recentMeta: { ...type.caption, color: colors.muted },
  recentChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: 2 },
  emptyRecent: {
    padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderStyle: 'dashed',
    borderColor: colors.border, gap: 4,
  },
  emptyTitle: { ...type.subhead, color: colors.ink },
  emptyBody: { ...type.callout, color: colors.muted },
  shortcuts: { gap: spacing.sm, marginTop: spacing.md },
  shortcutsWide: { flexDirection: 'row' },
  shortcut: {
    flex: 1, minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.borderSoft,
  },
  shortcutIcon: {
    width: 40, height: 40, borderRadius: radii.sm, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center',
  },
  shortcutCopy: { flex: 1, gap: 1 },
  shortcutTitle: { ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  shortcutBody: { ...type.caption, color: colors.muted },
});

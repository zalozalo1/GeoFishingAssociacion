import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthenticatedImage } from '@/components/authenticated-image';
import { ProfileHeader } from '@/components/profile-header';
import { TripPostCard } from '@/components/trip-post-card';
import {
  Button,
  EmptyState,
  InlineError,
  SegmentedControl,
  Skeleton,
  type SegmentOption,
} from '@/components/ui';
import { colors, layout, spacing, type } from '@/constants/theme';
import { useTripCardActions } from '@/hooks/use-trip-actions';
import { useTripsQuery } from '@/hooks/use-trips';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';
import { usePreference, type ProfileView } from '@/stores/preferences-store';
import type { TripFeedItem } from '@/types/models';
import { shortDate } from '@/utils/format';

const MODES: readonly SegmentOption<ProfileView>[] = [
  { value: 'grid', label: 'Photos', icon: 'grid-outline' },
  { value: 'list', label: 'Posts', icon: 'reorder-four-outline' },
];

const GRID_GAP = 2;

export default function Profile() {
  const { language, t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const busy = useAuthStore((state) => state.busy);
  const error = useAuthStore((state) => state.error);
  // The same shared-feed endpoint, narrowed to this member.
  const tripsQuery = useTripsQuery('mine', Boolean(user));
  const { confirmDelete, react } = useTripCardActions();
  // Stable across renders so the memoized card can skip rows that have not changed; see
  // the note on `TripPostCardProps`.
  const openTrip = useCallback((trip: TripFeedItem) => router.push(`/trip/${trip.id}`), []);
  const editTrip = useCallback(
    (trip: TripFeedItem) => router.push({ pathname: '/trip/edit', params: { id: trip.id } }),
    [],
  );
  const reactToTrip = useCallback(
    (trip: TripFeedItem, reaction: Parameters<typeof react>[1]) => void react(trip, reaction),
    [react],
  );
  // The stored preference is the screen's opening state, not its only state: switching
  // here is a look at the same trips, so it stays local rather than rewriting the setting.
  const preferredView = usePreference('profileView');
  const [mode, setMode] = useState<ProfileView>(preferredView);
  const { width } = useWindowDimensions();
  const trips = useMemo(() => tripsQuery.data?.pages.flatMap((page) => page.items) ?? [], [tripsQuery.data]);
  const tile = Math.floor((Math.min(width, layout.maxWidth) - GRID_GAP * 2) / 3);

  if (!user) return null;

  const refreshAll = () => {
    void refreshProfile();
    void tripsQuery.refetch();
  };

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <FlatList
      contentContainerStyle={styles.content}
      columnWrapperStyle={mode === 'grid' ? styles.gridRow : undefined}
      data={trips}
      ItemSeparatorComponent={mode === 'list' ? Separator : undefined}
      key={mode}
      keyExtractor={(item) => item.id}
      numColumns={mode === 'grid' ? 3 : 1}
      onEndReached={() => {
        if (tripsQuery.hasNextPage && !tripsQuery.isFetchingNextPage) void tripsQuery.fetchNextPage();
      }}
      onEndReachedThreshold={0.5}
      refreshControl={<RefreshControl
        refreshing={busy || (tripsQuery.isRefetching && !tripsQuery.isFetchingNextPage)}
        onRefresh={refreshAll}
        tintColor={colors.primary}
      />}
      ListHeaderComponent={<View style={styles.header}>
        <ProfileHeader
          onEditPhoto={() => router.push('/settings/profile')}
          onOpenSettings={() => router.push('/settings')}
          user={user}
        />

        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        {tripsQuery.isError ? <View style={styles.inlineError}>
          <InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} />
        </View> : null}

        <View style={styles.modeRow}>
          <SegmentedControl onChange={setMode} options={MODES.map((option) => ({
            ...option,
            label: t(option.value === 'grid' ? 'Photos' : 'Posts'),
          }))} value={mode} />
        </View>
      </View>}
      ListEmptyComponent={tripsQuery.isPending
        ? <View style={styles.loadingGrid}>
          {[0, 1, 2, 3, 4, 5].map((cell) => <Skeleton height={tile} key={cell} radius={0} width={tile} />)}
        </View>
        : <EmptyState
          icon="journal-outline"
          title={t('No trips yet')}
          body={t('Save a fishing trip and it appears here, and on the club journal for every member.')}
          action={<Button icon="add" title={t('Log a trip')} onPress={() => router.push('/trip/log')} />}
        />}
      ListFooterComponent={tripsQuery.isFetchingNextPage
        ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} />
        : tripsQuery.isFetchNextPageError
          ? <View style={styles.inlineError}>
            <InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.fetchNextPage()} />
          </View>
          : null}
      renderItem={({ item }) => mode === 'grid'
        ? <GridTile item={item} language={language} size={tile} onOpen={() => openTrip(item)} />
        : <TripPostCard
          item={item}
          onDelete={confirmDelete}
          onEdit={editTrip}
          onOpen={openTrip}
          onReact={reactToTrip}
          viewerId={user.id}
        />}
    />
  </SafeAreaView>;
}

/**
 * One tile in the profile grid: the trip's cover photo, or its name.
 *
 * A grid of dozens of tiles is the wrong place for a video player, so a trip covered by a
 * clip shows the same named tile as one with no media, badged with a camera. The clip
 * plays on the trip's own page.
 */
function GridTile({ item, language, size, onOpen }: {
  item: TripFeedItem;
  language: ReturnType<typeof useTranslation>['language'];
  size: number;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return <Pressable
    accessibilityLabel={t('Trip at %{spot}, %{date}', {
      spot: item.spotName,
      date: shortDate(item.startedAt, language),
    })}
    accessibilityRole="button"
    onPress={onOpen}
    style={({ pressed }) => [{ width: size, height: size }, styles.tile, pressed && styles.tilePressed]}
  >
    {item.coverPhotoId && item.coverMediaKind === 'image'
      ? <AuthenticatedImage
        accessibilityLabel=""
        ownerId={item.userId}
        photoId={item.coverPhotoId}
        style={styles.tileImage}
        version={item.updatedAt}
      />
      : <View style={styles.tileEmpty}>
        <Ionicons
          color={colors.primary}
          name={item.coverPhotoId ? 'videocam-outline' : 'fish-outline'}
          size={22}
        />
        <Text numberOfLines={2} style={styles.tileName}>{item.spotName}</Text>
      </View>}
    {item.photoCount > 1 ? <View style={styles.tileBadge}>
      <Ionicons color={colors.white} name="images" size={11} />
      <Text style={styles.tileBadgeText}>{item.photoCount}</Text>
    </View> : null}
  </Pressable>;
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', paddingBottom: spacing.huge, flexGrow: 1 },
  header: { paddingBottom: spacing.md },
  error: { ...type.callout, color: colors.danger, textAlign: 'center', marginTop: spacing.md },
  inlineError: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  modeRow: { paddingHorizontal: spacing.lg, marginTop: spacing.xl },
  gridRow: { gap: GRID_GAP },
  separator: { height: spacing.sm },
  tile: { backgroundColor: colors.surfaceSunken, marginBottom: GRID_GAP, overflow: 'hidden' },
  tilePressed: { opacity: 0.8 },
  tileImage: { ...StyleSheet.absoluteFill },
  tileEmpty: {
    ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center',
    gap: 4, padding: spacing.sm, backgroundColor: colors.primaryFaint,
  },
  tileName: { ...type.caption, fontSize: 10, color: colors.primaryDark, textAlign: 'center' },
  tileBadge: {
    position: 'absolute', right: 5, bottom: 5, flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 6, height: 20, borderRadius: 10, backgroundColor: 'rgba(5, 36, 48, 0.66)',
  },
  tileBadgeText: { ...type.caption, fontSize: 10, fontWeight: '800', color: colors.white },
  loadingGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP },
  footerLoader: { paddingVertical: spacing.xl },
});

import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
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
import { EmptyState, InlineError, SegmentedControl, Skeleton, type SegmentOption } from '@/components/ui';
import { colors, layout, spacing, type } from '@/constants/theme';
import { useMemberProfileQuery } from '@/hooks/use-members';
import { useTripCardActions } from '@/hooks/use-trip-actions';
import { useMemberTripsQuery } from '@/hooks/use-trips';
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

/** The in-club profile reached by tapping a member's face or name. */
export default function MemberProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const profileQuery = useMemberProfileQuery(id, Boolean(user));
  const tripsQuery = useMemberTripsQuery(id, Boolean(user) && profileQuery.isSuccess);
  const { confirmDelete, react } = useTripCardActions();
  const preferredView = usePreference('profileView');
  const [mode, setMode] = useState<ProfileView>(preferredView);
  const { width } = useWindowDimensions();
  const trips = useMemo(() => tripsQuery.data?.pages.flatMap((page) => page.items) ?? [], [tripsQuery.data]);
  const tile = Math.floor((Math.min(width, layout.maxWidth) - GRID_GAP * 2) / 3);
  const openTrip = useCallback((trip: TripFeedItem) => router.push(`/trip/${trip.id}`), []);
  const editTrip = useCallback(
    (trip: TripFeedItem) => router.push({ pathname: '/trip/edit', params: { id: trip.id } }),
    [],
  );
  const reactToTrip = useCallback(
    (trip: TripFeedItem, reaction: Parameters<typeof react>[1]) => void react(trip, reaction),
    [react],
  );

  if (!user) return null;

  const refresh = () => {
    void profileQuery.refetch();
    void tripsQuery.refetch();
  };
  const refreshing = profileQuery.isRefetching || (tripsQuery.isRefetching && !tripsQuery.isFetchingNextPage);

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <Stack.Screen options={{ headerShown: false }} />
    {profileQuery.isPending ? <View style={styles.loading}><Skeleton height={280} radius={0} /></View>
      : profileQuery.isError ? <View style={styles.error}><InlineError body={profileQuery.error.message} onRetry={() => void profileQuery.refetch()} /></View>
        : profileQuery.data ? <FlatList
          columnWrapperStyle={mode === 'grid' ? styles.gridRow : undefined}
          contentContainerStyle={styles.content}
          data={trips}
          ItemSeparatorComponent={mode === 'list' ? Separator : undefined}
          key={mode}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={<View style={styles.header}>
            <ProfileHeader onBack={() => router.back()} user={profileQuery.data} />
            <View style={styles.modeRow}>
              <SegmentedControl onChange={setMode} options={MODES.map((option) => ({
                ...option,
                label: t(option.value === 'grid' ? 'Photos' : 'Posts'),
              }))} value={mode} />
            </View>
          </View>}
          ListEmptyComponent={tripsQuery.isPending
            ? mode === 'grid'
              ? <View style={styles.loadingGrid}>
                {[0, 1, 2, 3, 4, 5].map((cell) => <Skeleton height={tile} key={cell} radius={0} width={tile} />)}
              </View>
              : <View style={styles.loading}><Skeleton height={200} /><Skeleton height={200} /></View>
            : tripsQuery.isError
              ? <View style={styles.error}><InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} /></View>
              : <EmptyState icon="journal-outline" title={t('No trips yet')} body={t('Save a fishing trip and it appears here, and on the club journal for every member.')} />}
          ListFooterComponent={tripsQuery.isFetchingNextPage
            ? <ActivityIndicator color={colors.primary} style={styles.footer} />
            : tripsQuery.isFetchNextPageError
              ? <View style={styles.error}><InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.fetchNextPage()} /></View>
              : null}
          onEndReached={() => {
            if (tripsQuery.hasNextPage && !tripsQuery.isFetchingNextPage) void tripsQuery.fetchNextPage();
          }}
          onEndReachedThreshold={0.5}
          numColumns={mode === 'grid' ? 3 : 1}
          refreshControl={<RefreshControl onRefresh={refresh} refreshing={refreshing} tintColor={colors.primary} />}
          renderItem={({ item }) => mode === 'grid'
            ? <GridTile item={item} size={tile} onOpen={() => openTrip(item)} />
            : <TripPostCard
              item={item}
              onDelete={confirmDelete}
              onEdit={editTrip}
              onOpen={openTrip}
              onReact={reactToTrip}
              viewerId={user.id}
            />}
        /> : null}
  </SafeAreaView>;
}

function Separator() { return <View style={styles.separator} />; }

function GridTile({ item, size, onOpen }: {
  item: TripFeedItem;
  size: number;
  onOpen: () => void;
}) {
  const { language, t } = useTranslation();
  return <Pressable
    accessibilityLabel={t('Trip at %{spot}, %{date}', { spot: item.spotName, date: shortDate(item.startedAt, language) })}
    accessibilityRole="button"
    onPress={onOpen}
    style={({ pressed }) => [{ width: size, height: size }, styles.tile, pressed && styles.tilePressed]}
  >
    {item.coverPhotoId && item.coverMediaKind === 'image'
      ? <AuthenticatedImage accessibilityLabel="" ownerId={item.userId} photoId={item.coverPhotoId} style={styles.tileImage} version={item.updatedAt} />
      : <View style={styles.tileEmpty}>
        <Ionicons color={colors.primary} name={item.coverPhotoId ? 'videocam-outline' : 'fish-outline'} size={22} />
        <Text numberOfLines={2} style={styles.tileName}>{item.spotName}</Text>
      </View>}
    {item.photoCount > 1 ? <View style={styles.tileBadge}>
      <Ionicons color={colors.white} name="images" size={11} />
      <Text style={styles.tileBadgeText}>{item.photoCount}</Text>
    </View> : null}
  </Pressable>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', paddingBottom: spacing.huge, flexGrow: 1 },
  header: { paddingBottom: spacing.md },
  modeRow: { paddingHorizontal: spacing.lg, marginTop: spacing.xl },
  loading: { padding: spacing.lg, gap: spacing.md },
  loadingGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP },
  error: { padding: spacing.lg },
  separator: { height: spacing.sm },
  footer: { paddingVertical: spacing.xl },
  gridRow: { gap: GRID_GAP },
  tile: { backgroundColor: colors.surfaceSunken, marginBottom: GRID_GAP, overflow: 'hidden' },
  tilePressed: { opacity: 0.8 },
  tileImage: { ...StyleSheet.absoluteFill },
  tileEmpty: {
    ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 4,
    padding: spacing.sm, backgroundColor: colors.primaryFaint,
  },
  tileName: { ...type.caption, fontSize: 10, color: colors.primaryDark, textAlign: 'center' },
  tileBadge: {
    position: 'absolute', right: 5, bottom: 5, flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingHorizontal: 6, height: 20, borderRadius: 10, backgroundColor: 'rgba(5, 36, 48, 0.66)',
  },
  tileBadgeText: { ...type.caption, fontSize: 10, fontWeight: '800', color: colors.white },
});

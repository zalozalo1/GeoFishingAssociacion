import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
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
import { TripPostCard } from '@/components/trip-post-card';
import {
  Avatar,
  Badge,
  BottomSheet,
  Button,
  EmptyState,
  IconButton,
  InlineError,
  SegmentedControl,
  SheetAction,
  Skeleton,
  type SegmentOption,
} from '@/components/ui';
import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';
import { useTripCardActions } from '@/hooks/use-trip-actions';
import { useJournalOverviewQuery, useTripsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';
import type { TripFeedItem } from '@/types/models';
import { shortDate } from '@/utils/format';

type ViewMode = 'grid' | 'list';

const MODES: readonly SegmentOption<ViewMode>[] = [
  { value: 'grid', label: 'Photos', icon: 'grid-outline' },
  { value: 'list', label: 'Posts', icon: 'reorder-four-outline' },
];

const GRID_GAP = 2;

export default function Profile() {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const busy = useAuthStore((state) => state.busy);
  const error = useAuthStore((state) => state.error);
  // The same shared-feed endpoint, narrowed to this member. The counts come from the
  // overview query -- already cached by the home screen -- because a total taken from the
  // loaded pages would understate it for anyone who has not scrolled to the end.
  const tripsQuery = useTripsQuery('mine', Boolean(user));
  const overview = useJournalOverviewQuery(Boolean(user));
  const { confirmDelete, react } = useTripCardActions();
  const [mode, setMode] = useState<ViewMode>('grid');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { width } = useWindowDimensions();
  const trips = useMemo(() => tripsQuery.data?.pages.flatMap((page) => page.items) ?? [], [tripsQuery.data]);
  const tile = Math.floor((Math.min(width, layout.maxWidth) - GRID_GAP * 2) / 3);

  if (!user) return null;

  const refreshAll = () => {
    void refreshProfile();
    void tripsQuery.refetch();
    void overview.refetch();
  };

  const signOut = async () => {
    setSettingsOpen(false);
    await logout();
    router.replace('/(auth)/login');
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
        <View style={styles.cover}>
          <View style={styles.coverBubble} />
          <View style={styles.coverBubbleSmall} />
          <IconButton
            color={colors.white}
            icon="settings-outline"
            label="Account settings"
            onPress={() => setSettingsOpen(true)}
            style={styles.settingsButton}
          />
        </View>

        <View style={styles.identity}>
          <Avatar name={user.name} ring size={92} style={styles.avatar} />
          <Text numberOfLines={1} style={styles.name}>{user.name}</Text>
          <Text numberOfLines={1} style={styles.email}>{user.email}</Text>
          <View style={styles.badges}>
            <Badge tone={user.status === 'active' ? 'success' : 'accent'}>{user.status}</Badge>
            {user.role === 'admin' ? <Badge tone="brand">admin</Badge> : null}
          </View>
        </View>

        <View style={[styles.statsCard, shadow.sm]}>
          <Stat label="trips shared" value={overview.data?.totalTrips} />
        </View>

        <Button
          icon="add"
          title="Log a fishing trip"
          onPress={() => router.push('/trip/log')}
          style={styles.logButton}
        />

        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        {tripsQuery.isError ? <View style={styles.inlineError}>
          <InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} />
        </View> : null}

        <View style={styles.modeRow}>
          <SegmentedControl onChange={setMode} options={MODES} value={mode} />
        </View>
      </View>}
      ListEmptyComponent={tripsQuery.isPending
        ? <View style={styles.loadingGrid}>
          {[0, 1, 2, 3, 4, 5].map((cell) => <Skeleton height={tile} key={cell} radius={0} width={tile} />)}
        </View>
        : <EmptyState
          icon="journal-outline"
          title="No trips yet"
          body="Save a fishing trip and it appears here, and on the club journal for every member."
          action={<Button icon="add" title="Log a trip" onPress={() => router.push('/trip/log')} />}
        />}
      ListFooterComponent={tripsQuery.isFetchingNextPage
        ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} />
        : tripsQuery.isFetchNextPageError
          ? <View style={styles.inlineError}>
            <InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.fetchNextPage()} />
          </View>
          : null}
      renderItem={({ item }) => mode === 'grid'
        ? <GridTile item={item} size={tile} onOpen={() => router.push(`/trip/${item.id}`)} />
        : <TripPostCard
          item={item}
          onDelete={() => confirmDelete(item)}
          onEdit={() => router.push({ pathname: '/trip/edit', params: { id: item.id } })}
          onOpen={() => router.push(`/trip/${item.id}`)}
          onReact={(reaction) => void react(item, reaction)}
          viewerId={user.id}
        />}
    />

    <BottomSheet
      onClose={() => setSettingsOpen(false)}
      subtitle={user.email}
      title="Account"
      visible={settingsOpen}
    >
      <SheetAction
        icon="refresh-outline"
        label="Refresh account"
        description="Check your membership status with the association"
        onPress={() => { setSettingsOpen(false); void refreshProfile(); }}
      />
      <SheetAction
        icon="log-out-outline"
        label="Sign out"
        description="Clears this device's session and cached journal"
        tone="danger"
        onPress={() => void signOut()}
      />
    </BottomSheet>
  </SafeAreaView>;
}

function Stat({ value, label }: { value: number | undefined; label: string }) {
  return <View accessibilityLabel={`${value ?? 0} ${label}`} style={styles.stat}>
    {value == null
      ? <Skeleton height={24} width={34} />
      : <Text style={styles.statValue}>{value}</Text>}
    <Text style={styles.statLabel}>{label}</Text>
  </View>;
}

/**
 * One tile in the profile grid: the trip's cover photo, or its name.
 *
 * A grid of dozens of tiles is the wrong place for a video player, so a trip covered by a
 * clip shows the same named tile as one with no media, badged with a camera. The clip
 * plays on the trip's own page.
 */
function GridTile({ item, size, onOpen }: { item: TripFeedItem; size: number; onOpen: () => void }) {
  return <Pressable
    accessibilityLabel={`Trip at ${item.spotName}, ${shortDate(item.startedAt)}`}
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
  cover: { height: 108, backgroundColor: colors.navy, overflow: 'hidden' },
  coverBubble: {
    position: 'absolute', width: 210, height: 210, borderRadius: 105,
    backgroundColor: colors.primaryDark, right: -54, top: -96, opacity: 0.85,
  },
  coverBubbleSmall: {
    position: 'absolute', width: 92, height: 92, borderRadius: 46,
    backgroundColor: colors.primary, left: -22, bottom: -46, opacity: 0.5,
  },
  settingsButton: { position: 'absolute', right: spacing.md, top: spacing.md },
  identity: { alignItems: 'center', paddingHorizontal: spacing.lg, gap: 3, marginTop: -46 },
  avatar: { marginBottom: spacing.sm },
  name: { ...type.title, color: colors.ink, textAlign: 'center' },
  email: { ...type.callout, color: colors.muted },
  badges: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  statsCard: {
    flexDirection: 'row', alignItems: 'center', marginHorizontal: spacing.lg, marginTop: spacing.lg,
    paddingVertical: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.borderSoft,
  },
  stat: { flex: 1, alignItems: 'center', gap: 3 },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: colors.border },
  statValue: { ...type.title, color: colors.ink },
  statLabel: { ...type.caption, color: colors.muted },
  logButton: { marginHorizontal: spacing.lg, marginTop: spacing.md },
  error: { ...type.callout, color: colors.danger, textAlign: 'center', marginTop: spacing.md },
  inlineError: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  modeRow: { paddingHorizontal: spacing.lg, marginTop: spacing.lg },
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

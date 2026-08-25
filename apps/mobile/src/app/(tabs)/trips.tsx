import { router } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TripPostCard } from '@/components/trip-post-card';
import {
  Button,
  EmptyState,
  ErrorState,
  FeedSkeleton,
  FloatingActionButton,
  InlineError,
} from '@/components/ui';
import { colors, layout, spacing, type } from '@/constants/theme';
import { useTripCardActions } from '@/hooks/use-trip-actions';
import { useTripsQuery } from '@/hooks/use-trips';
import { useTranslation } from '@/i18n/use-translation';
import type { TripFeedItem } from '@/types/models';
import { useAuthStore } from '@/stores/auth-store';

export default function Trips() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  // The journal is the club's shared feed; a member's own trips live on their profile.
  const tripsQuery = useTripsQuery('community', Boolean(user));
  const { confirmDelete, react } = useTripCardActions();
  const trips = useMemo(() => tripsQuery.data?.pages.flatMap((page) => page.items) ?? [], [tripsQuery.data]);

  // One handler for the whole list rather than a fresh closure per row. `TripPostCard` is
  // memoized, and a new function per card on every render would make its props new every
  // time and skip the memo entirely -- so the feed would re-render every visible card
  // whenever anyone's reaction or comment count changed.
  const openTrip = useCallback((trip: TripFeedItem) => router.push(`/trip/${trip.id}`), []);
  const editTrip = useCallback(
    (trip: TripFeedItem) => router.push({ pathname: '/trip/edit', params: { id: trip.id } }),
    [],
  );
  const reactToTrip = useCallback(
    (trip: TripFeedItem, reaction: Parameters<typeof react>[1]) => void react(trip, reaction),
    [react],
  );
  const viewerId = user?.id ?? '';
  const renderTrip = useCallback(({ item }: { item: TripFeedItem }) => <TripPostCard
    item={item}
    onDelete={confirmDelete}
    onEdit={editTrip}
    onOpen={openTrip}
    onReact={reactToTrip}
    viewerId={viewerId}
  />, [confirmDelete, editTrip, openTrip, reactToTrip, viewerId]);

  if (!user) return null;
  if (tripsQuery.isError && !tripsQuery.data) return <SafeAreaView edges={['top']} style={styles.safe}>
    <ErrorState body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} />
  </SafeAreaView>;

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <View style={styles.header}>
      <Text style={styles.title}>{t('Journal')}</Text>
      <Text style={styles.subtitle}>{t("Every member's trips, newest first")}</Text>
    </View>

    <FlatList
      contentContainerStyle={styles.content}
      data={trips}
      ItemSeparatorComponent={Separator}
      keyExtractor={(item) => item.id}
      onEndReached={() => {
        if (tripsQuery.hasNextPage && !tripsQuery.isFetchingNextPage) void tripsQuery.fetchNextPage();
      }}
      onEndReachedThreshold={0.5}
      refreshControl={<RefreshControl
        refreshing={tripsQuery.isRefetching && !tripsQuery.isFetchingNextPage}
        onRefresh={() => void tripsQuery.refetch()}
        tintColor={colors.primary}
      />}
      removeClippedSubviews
      ListHeaderComponent={tripsQuery.isRefetchError
        ? <View style={styles.inlineError}>
          <InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} />
        </View>
        : null}
      ListEmptyComponent={tripsQuery.isPending
        ? <FeedSkeleton />
        : <EmptyState
          icon="boat-outline"
          title={t('No trips shared yet')}
          body={t('When a member saves a fishing trip it appears here for the whole club.')}
          action={<Button icon="add" title={t('Log a trip')} onPress={() => router.push('/trip/log')} />}
        />}
      ListFooterComponent={tripsQuery.isFetchingNextPage
        ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} />
        : tripsQuery.isFetchNextPageError
          ? <View style={styles.inlineError}>
            <InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.fetchNextPage()} />
          </View>
          : trips.length ? <Text style={styles.endNote}>{t('You have reached the end of the journal.')}</Text> : null}
      renderItem={renderTrip}
    />

    <View pointerEvents="box-none" style={styles.fabWrap}>
      <FloatingActionButton
        icon="add"
        label={t('Log a fishing trip')}
        onPress={() => router.push('/trip/log')}
      />
    </View>
  </SafeAreaView>;
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md, gap: 1,
    backgroundColor: colors.background,
  },
  title: { ...type.display, color: colors.ink },
  subtitle: { ...type.callout, color: colors.muted },
  content: { width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center', paddingBottom: 96, flexGrow: 1 },
  separator: { height: spacing.sm },
  inlineError: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  footerLoader: { paddingVertical: spacing.xl },
  endNote: { ...type.caption, color: colors.faint, textAlign: 'center', paddingVertical: spacing.xl },
  fabWrap: { position: 'absolute', right: spacing.lg, bottom: spacing.lg },
});

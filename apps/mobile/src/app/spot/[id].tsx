import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { LocationPickerMap } from '@/components/LocationPickerMap';
import { DirectionsButton } from '@/components/directions-button';
import { TripPostCard } from '@/components/trip-post-card';
import { Card, EmptyState, ErrorState, InlineError, LoadingState } from '@/components/ui';
import { colors, layout, shadow, spacing, type } from '@/constants/theme';
import { useTripCardActions } from '@/hooks/use-trip-actions';
import { useSpotQuery, useSpotTripsQuery } from '@/hooks/use-trips';
import { countLabel } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';
import type { TripFeedItem } from '@/types/models';
import { shortDate } from '@/utils/format';

export default function SpotHistoryScreen() {
  const { language, t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((state) => state.user);
  const spotQuery = useSpotQuery(id, Boolean(user));
  const tripsQuery = useSpotTripsQuery(id, Boolean(user));
  const { confirmDelete, react } = useTripCardActions();
  const trips = useMemo(() => tripsQuery.data?.pages.flatMap((page) => page.items) ?? [], [tripsQuery.data]);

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
  if (spotQuery.isPending) return <LoadingState label={t('Loading fishing spot')} />;
  if (spotQuery.isError || !spotQuery.data) return <ErrorState
    body={spotQuery.error?.message ?? t('This spot is not publicly visible.')}
    onRetry={() => void spotQuery.refetch()}
    title={t('Spot unavailable')}
  />;

  const spot = spotQuery.data;
  return <>
    <Stack.Screen options={{ title: spot.name }} />
    <FlatList
      contentContainerStyle={styles.content}
      data={trips}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={<View style={styles.header}>
        <View style={styles.heading}>
          <Text style={styles.eyebrow}>{t('Association fishing spot')}</Text>
          <Text style={styles.title}>{spot.name}</Text>
          <Text style={styles.subtitle}>
            {countLabel(spot.tripCount, 'visibleTrip', language)} · {t('latest %{date}', { date: shortDate(spot.latestTripAt, language) })}
          </Text>
        </View>
        <View style={[styles.map, shadow.sm]}>
          <LocationPickerMap
            editable={false}
            height={230}
            latitude={spot.latitude}
            longitude={spot.longitude}
            onLocationChange={() => {}}
          />
        </View>
        <View style={styles.directions}>
          <DirectionsButton latitude={spot.latitude} longitude={spot.longitude} />
        </View>
        <Card style={styles.coordinates} variant="flat">
          <Ionicons color={colors.primaryDark} name="location-outline" size={19} />
          <Text style={styles.coordinateText}>
            {spot.latitude.toFixed(5)}, {spot.longitude.toFixed(5)}
          </Text>
        </Card>
        <Text style={styles.historyTitle}>{t('Trip history')}</Text>
        {tripsQuery.isError ? <InlineError
          body={tripsQuery.error.message}
          onRetry={() => void tripsQuery.refetch()}
        /> : null}
      </View>}
      ListEmptyComponent={tripsQuery.isPending
        ? <LoadingState label={t('Loading trip history')} />
        : <EmptyState
          body={t('This spot has no trips currently visible to members.')}
          icon="fish-outline"
          title={t('No visible trips')}
        />}
      ListFooterComponent={tripsQuery.isFetchingNextPage
        ? <ActivityIndicator color={colors.primary} style={styles.footer} />
        : null}
      onEndReached={() => {
        if (tripsQuery.hasNextPage && !tripsQuery.isFetchingNextPage) {
          void tripsQuery.fetchNextPage();
        }
      }}
      onEndReachedThreshold={0.5}
      refreshControl={<RefreshControl
        onRefresh={() => {
          void spotQuery.refetch();
          void tripsQuery.refetch();
        }}
        refreshing={spotQuery.isRefetching || tripsQuery.isRefetching}
        tintColor={colors.primary}
      />}
      renderItem={({ item }) => <TripPostCard
        item={item}
        onDelete={confirmDelete}
        onEdit={editTrip}
        onOpen={openTrip}
        onReact={reactToTrip}
        viewerId={user.id}
      />}
    />
  </>;
}

const styles = StyleSheet.create({
  content: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    paddingBottom: spacing.xxl, flexGrow: 1,
  },
  header: { gap: spacing.md, paddingBottom: spacing.lg },
  heading: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.xs },
  eyebrow: { ...type.overline, color: colors.primaryDark },
  title: { ...type.display, color: colors.ink },
  subtitle: { ...type.callout, color: colors.muted },
  map: { height: 230, overflow: 'hidden' },
  directions: { marginHorizontal: spacing.lg },
  coordinates: {
    marginHorizontal: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  coordinateText: { ...type.callout, color: colors.inkSoft },
  historyTitle: { ...type.heading, color: colors.ink, paddingHorizontal: spacing.lg, marginTop: spacing.sm },
  separator: { height: spacing.sm },
  footer: { paddingVertical: spacing.xl },
});

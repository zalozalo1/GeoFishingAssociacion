import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { MapViewportReport } from '@/components/OpenFreeMapView';
import { TripMap } from '@/components/TripMap';
import { InlineError } from '@/components/ui';
import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';
import { tripKeys, useTripPointsQuery } from '@/hooks/use-trips';
import {
  normalizeViewport,
  viewportContains,
  viewportKey,
  type MapViewport,
} from '@/services/map-viewport';
import { useAuthStore } from '@/stores/auth-store';
import type { TripPoint } from '@/types/models';
import { plural, shortDate } from '@/utils/format';

/**
 * The club's spots, drawn where they were fished.
 *
 * The map loads by region rather than all at once: it reports the window the camera has
 * settled on and asks for the spots inside it, so opening the screen costs one screenful
 * instead of the whole archive. Everything already loaded is kept, so panning back over
 * ground the member has already covered draws instantly and asks for nothing.
 */
export default function MapScreen() {
  const user = useAuthStore((state) => state.user);
  const client = useQueryClient();
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const tripsQuery = useTripPointsQuery(viewport, Boolean(user) && viewport !== null);
  const page = tripsQuery.data;
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const carouselRef = useRef<FlatList<TripPoint>>(null);
  const { width } = useWindowDimensions();
  const cardWidth = Math.min(width - spacing.lg * 2, 420);
  const snapInterval = cardWidth + spacing.sm;

  // Every spot the map has been shown so far, keyed by id. This is what makes panning
  // continuous: a region that was loaded once never has to be asked for again.
  const loadedRef = useRef(new Map<string, TripPoint>());
  const [loaded, setLoaded] = useState<TripPoint[]>([]);

  const handleViewportChange = useCallback((report: MapViewportReport) => {
    const next = normalizeViewport(report);
    if (!next) return;
    // The normalized window is snapped to a grid, so a small pan usually resolves to the
    // window already loaded: this changes nothing, and no request is made.
    setViewport((current) => (
      current && viewportKey(current) === viewportKey(next) ? current : next
    ));
  }, []);

  useEffect(() => {
    if (!page) return;
    const cache = loadedRef.current;
    page.items.forEach((point) => cache.set(point.id, point));
    const bounds = page.bounds;
    // A window the server answered in full is the authority on what is inside it, so a
    // spot cached there that did not come back has been deleted, or its author suspended.
    // A truncated answer proves nothing about what it left out, so it prunes nothing.
    if (bounds && !page.truncated) {
      const returned = new Set(page.items.map((point) => point.id));
      cache.forEach((point, id) => {
        if (!returned.has(id) && viewportContains(bounds, point)) cache.delete(id);
      });
    }
    setLoaded([...cache.values()].sort((first, second) => (
      second.startedAt.localeCompare(first.startedAt)
    )));
  }, [page]);

  const trips = useMemo(() => (
    viewport ? loaded.filter((trip) => viewportContains(viewport, trip)) : loaded
  ), [loaded, viewport]);

  const refresh = useCallback(() => {
    // Every window the map holds is under this one prefix, so the region on screen
    // refetches now and the rest are refetched if the member pans back to them.
    void client.invalidateQueries({ queryKey: tripKeys.points });
  }, [client]);

  const activeSelectedTripId = trips.some((trip) => trip.id === selectedTripId) ? selectedTripId : null;

  const selectTrip = useCallback((trip: TripPoint) => {
    setSelectedTripId(trip.id);
    const index = trips.findIndex((item) => item.id === trip.id);
    if (index >= 0) carouselRef.current?.scrollToOffset({ offset: index * snapInterval, animated: true });
  }, [snapInterval, trips]);

  // Swiping the carousel is the same act as tapping a pin: whatever card settles under
  // the thumb becomes the selection, and the map follows it.
  const handleCarouselSettle = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(event.nativeEvent.contentOffset.x / snapInterval);
    const trip = trips[index];
    if (trip && trip.id !== selectedTripId) setSelectedTripId(trip.id);
  }, [selectedTripId, snapInterval, trips]);

  if (!user) return null;

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <View style={styles.header}>
      <View style={styles.headerCopy}>
        <Text style={styles.title}>Spot map</Text>
        <Text style={styles.subtitle}>
          {plural(trips.length, 'spot')} in view{page?.truncated ? ' · zoom in for more' : ''}
        </Text>
      </View>
      {/* A full-bleed map has nothing to pull down, so refreshing gets its own control. */}
      <Pressable
        accessibilityLabel="Refresh fishing spots"
        accessibilityRole="button"
        accessibilityState={{ busy: tripsQuery.isRefetching }}
        disabled={tripsQuery.isRefetching}
        hitSlop={8}
        onPress={refresh}
        style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
      >
        {tripsQuery.isRefetching
          ? <ActivityIndicator color={colors.primaryDark} size="small" />
          : <Ionicons color={colors.primaryDark} name="refresh" size={19} />}
      </Pressable>
    </View>

    {tripsQuery.isError ? <View style={styles.inlineError}>
      <InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} />
    </View> : null}

    <View style={styles.body}>
      <TripMap
        fill
        onSelectTrip={selectTrip}
        onViewportChange={handleViewportChange}
        selectedTripId={activeSelectedTripId}
        trips={trips}
      />

      {/* The map never blanks while the next region arrives: the spots already drawn stay
          put, and this says the rest is on its way. */}
      {tripsQuery.isFetching ? <View pointerEvents="none" style={styles.loadingPill}>
        <ActivityIndicator color={colors.primaryDark} size="small" />
        <Text style={styles.loadingPillText}>Loading spots</Text>
      </View> : null}

      {trips.length ? <View pointerEvents="box-none" style={styles.carouselLayer}>
        <FlatList
          contentContainerStyle={[styles.carousel, { paddingHorizontal: (width - cardWidth) / 2 }]}
          data={trips}
          decelerationRate="fast"
          getItemLayout={(_data, index) => ({ length: snapInterval, offset: snapInterval * index, index })}
          horizontal
          keyExtractor={(item) => item.id}
          onMomentumScrollEnd={handleCarouselSettle}
          ref={carouselRef}
          showsHorizontalScrollIndicator={false}
          snapToInterval={snapInterval}
          renderItem={({ item }) => <SpotCard
            onOpen={() => router.push(`/trip/${item.id}`)}
            selected={item.id === activeSelectedTripId}
            trip={item}
            width={cardWidth}
          />}
        />
      </View> : <View pointerEvents="none" style={styles.mapEmpty}>
        <Text style={styles.mapEmptyText}>
          {tripsQuery.isFetching
            ? 'Looking for fishing spots here'
            : 'No club spots in this part of the map yet — pan or zoom out to find more'}
        </Text>
      </View>}
    </View>
  </SafeAreaView>;
}

/** The card that rides along the bottom of the map, one per saved spot. */
function SpotCard({ trip, width, selected, onOpen }: {
  trip: TripPoint;
  width: number;
  selected: boolean;
  onOpen: () => void;
}) {
  return <Pressable
    accessibilityHint="Opens this trip"
    accessibilityLabel={`${trip.spotName} by ${trip.isOwn ? 'you' : trip.author.name}`}
    accessibilityRole="button"
    accessibilityState={{ selected }}
    onPress={onOpen}
    style={({ pressed }) => [styles.card, shadow.md, { width }, selected && styles.cardSelected, pressed && styles.pressed]}
  >
    <View style={[styles.cardIcon, !trip.isOwn && styles.cardIconShared]}>
      <Ionicons color={colors.white} name="fish" size={20} />
    </View>
    <View style={styles.cardCopy}>
      <Text numberOfLines={1} style={styles.cardTitle}>{trip.spotName}</Text>
      <Text numberOfLines={1} style={styles.cardMeta}>
        {trip.isOwn ? 'You' : trip.author.name} · {shortDate(trip.startedAt)}
      </Text>
    </View>
    <Ionicons color={colors.faint} name="chevron-forward" size={18} />
  </Pressable>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    width: '100%', maxWidth: layout.wideMaxWidth, alignSelf: 'center',
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md,
  },
  headerCopy: { flex: 1, gap: 1 },
  title: { ...type.title, color: colors.ink },
  subtitle: { ...type.caption, color: colors.muted },
  refresh: {
    width: layout.touch, height: layout.touch, borderRadius: radii.pill,
    backgroundColor: colors.primaryFaint, alignItems: 'center', justifyContent: 'center',
  },
  inlineError: { paddingHorizontal: spacing.lg },
  body: { flex: 1, overflow: 'hidden', backgroundColor: colors.backgroundAlt },
  loadingPill: {
    position: 'absolute', top: spacing.md, alignSelf: 'center', zIndex: 6,
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    paddingHorizontal: spacing.md, paddingVertical: spacing.xs,
    borderRadius: radii.pill, backgroundColor: colors.glass, ...shadow.md,
  },
  loadingPillText: { ...type.caption, color: colors.inkSoft },
  carouselLayer: { position: 'absolute', left: 0, right: 0, bottom: spacing.lg },
  carousel: { gap: spacing.sm, alignItems: 'center' },
  mapEmpty: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: spacing.xl, alignItems: 'center' },
  mapEmptyText: {
    ...type.caption, color: colors.inkSoft, textAlign: 'center', backgroundColor: colors.glass,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radii.pill, overflow: 'hidden',
  },
  card: {
    minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface,
    borderWidth: 1.5, borderColor: 'transparent',
  },
  cardSelected: { borderColor: colors.primary },
  cardIcon: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  cardIconShared: { backgroundColor: colors.navy },
  cardCopy: { flex: 1, gap: 2 },
  cardTitle: { ...type.subhead, color: colors.ink },
  cardMeta: { ...type.caption, color: colors.muted },
  pressed: { opacity: 0.8 },
});

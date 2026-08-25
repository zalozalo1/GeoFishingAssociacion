import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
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
import { BottomSheet, InlineError, SheetAction } from '@/components/ui';
import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';
import { spotKeys, useSpotPointsQuery } from '@/hooks/use-trips';
import { countLabel } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import {
  normalizeViewport,
  viewportCovers,
  viewportContains,
  viewportKey,
  type MapViewport,
} from '@/services/map-viewport';
import { useAuthStore } from '@/stores/auth-store';
import type { SpotPoint } from '@/types/models';
import { shortDate } from '@/utils/format';

/** The club map is one card and one clustered map point per canonical fishing spot. */
export default function MapScreen() {
  const { language, t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const client = useQueryClient();
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const spotsQuery = useSpotPointsQuery(viewport, Boolean(user) && viewport !== null);
  const page = spotsQuery.data;
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const [overlappingSpots, setOverlappingSpots] = useState<SpotPoint[]>([]);
  const carouselRef = useRef<FlatList<SpotPoint>>(null);
  const { width } = useWindowDimensions();
  const cardWidth = Math.min(width - spacing.lg * 2, 420);
  const snapInterval = cardWidth + spacing.sm;

  const handleViewportChange = useCallback((report: MapViewportReport) => {
    setViewport((current) => {
      // The requested window is padded beyond the screen. Keep using it until the visible
      // camera actually leaves that coverage instead of minting a query key for every nudge.
      if (current && viewportCovers(current, report)) return current;
      const next = normalizeViewport(report);
      if (!next || (current && viewportKey(current) === viewportKey(next))) return current;
      return next;
    });
  }, []);

  const spots = useMemo(() => (
    viewport
      ? (page?.items ?? []).filter((spot) => viewportContains(viewport, spot))
      : (page?.items ?? [])
  ), [page, viewport]);

  const refresh = useCallback(() => {
    void client.invalidateQueries({ queryKey: spotKeys.points });
  }, [client]);

  const activeSelectedSpotId = spots.some((spot) => spot.id === selectedSpotId)
    ? selectedSpotId
    : null;

  const selectSpot = useCallback((spot: SpotPoint) => {
    setSelectedSpotId(spot.id);
    const index = spots.findIndex((item) => item.id === spot.id);
    if (index >= 0) {
      carouselRef.current?.scrollToOffset({ offset: index * snapInterval, animated: true });
    }
  }, [snapInterval, spots]);

  const handleCarouselSettle = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(event.nativeEvent.contentOffset.x / snapInterval);
    const spot = spots[index];
    if (spot && spot.id !== selectedSpotId) setSelectedSpotId(spot.id);
  }, [selectedSpotId, snapInterval, spots]);

  if (!user) return null;

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <View style={styles.header}>
      <View style={styles.headerCopy}>
        <Text style={styles.title}>{t('Spot map')}</Text>
        <Text style={styles.subtitle}>
          {countLabel(spots.length, 'spot', language)} {t('in view')}
          {page?.truncated ? ` · ${t('zoom in for more')}` : ''}
        </Text>
      </View>
      <Pressable
        accessibilityLabel={t('Refresh fishing spots')}
        accessibilityRole="button"
        accessibilityState={{ busy: spotsQuery.isRefetching }}
        disabled={spotsQuery.isRefetching}
        hitSlop={8}
        onPress={refresh}
        style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
      >
        {spotsQuery.isRefetching
          ? <ActivityIndicator color={colors.primaryDark} size="small" />
          : <Ionicons color={colors.primaryDark} name="refresh" size={19} />}
      </Pressable>
    </View>

    {spotsQuery.isError ? <View style={styles.inlineError}>
      <InlineError body={spotsQuery.error.message} onRetry={() => void spotsQuery.refetch()} />
    </View> : null}

    <View style={styles.body}>
      <TripMap
        fill
        onOverlappingSpots={setOverlappingSpots}
        onSelectSpot={selectSpot}
        onViewportChange={handleViewportChange}
        selectedSpotId={activeSelectedSpotId}
        spots={spots}
      />

      {spotsQuery.isFetching ? <View pointerEvents="none" style={styles.loadingPill}>
        <ActivityIndicator color={colors.primaryDark} size="small" />
        <Text style={styles.loadingPillText}>{t('Loading spots')}</Text>
      </View> : null}

      {spots.length ? <View pointerEvents="box-none" style={styles.carouselLayer}>
        <FlatList
          contentContainerStyle={[styles.carousel, { paddingHorizontal: (width - cardWidth) / 2 }]}
          data={spots}
          decelerationRate="fast"
          getItemLayout={(_data, index) => ({ length: snapInterval, offset: snapInterval * index, index })}
          horizontal
          keyExtractor={(item) => item.id}
          onMomentumScrollEnd={handleCarouselSettle}
          ref={carouselRef}
          renderItem={({ item }) => <SpotCard
            onOpen={() => router.push({ pathname: '/spot/[id]', params: { id: item.id } })}
            selected={item.id === activeSelectedSpotId}
            spot={item}
            width={cardWidth}
          />}
          showsHorizontalScrollIndicator={false}
          snapToInterval={snapInterval}
        />
      </View> : <View pointerEvents="none" style={styles.mapEmpty}>
        <Text style={styles.mapEmptyText}>
          {spotsQuery.isFetching
            ? t('Looking for fishing spots here')
            : t('No club spots in this part of the map yet — pan or zoom out to find more')}
        </Text>
      </View>}
    </View>

    <BottomSheet
      onClose={() => setOverlappingSpots([])}
      subtitle={t('These canonical locations share the same visible map position.')}
      title={t('Spots here')}
      visible={overlappingSpots.length > 0}
    >
      {overlappingSpots.map((spot) => <SheetAction
        description={`${countLabel(spot.tripCount, 'trip', language)} · ${t('latest %{date}', {
          date: shortDate(spot.latestTripAt, language),
        })}`}
        icon="location-outline"
        key={spot.id}
        label={spot.name}
        onPress={() => {
          setOverlappingSpots([]);
          selectSpot(spot);
        }}
      />)}
    </BottomSheet>
  </SafeAreaView>;
}

function SpotCard({ spot, width, selected, onOpen }: {
  spot: SpotPoint;
  width: number;
  selected: boolean;
  onOpen: () => void;
}) {
  const { language, t } = useTranslation();
  return <Pressable
    accessibilityHint={t("Opens this spot's trip history")}
    accessibilityLabel={`${spot.name}, ${countLabel(spot.tripCount, 'trip', language)}`}
    accessibilityRole="button"
    accessibilityState={{ selected }}
    onPress={onOpen}
    style={({ pressed }) => [
      styles.card, shadow.md, { width }, selected && styles.cardSelected, pressed && styles.pressed,
    ]}
  >
    <View style={styles.cardIcon}>
      <Ionicons color={colors.white} name="fish" size={20} />
    </View>
    <View style={styles.cardCopy}>
      <Text numberOfLines={1} style={styles.cardTitle}>{spot.name}</Text>
      <Text numberOfLines={1} style={styles.cardMeta}>
        {countLabel(spot.tripCount, 'trip', language)} · {t('latest %{date}', {
          date: shortDate(spot.latestTripAt, language),
        })}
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
  mapEmpty: {
    position: 'absolute', left: spacing.lg, right: spacing.lg,
    bottom: spacing.xl, alignItems: 'center',
  },
  mapEmptyText: {
    ...type.caption, color: colors.inkSoft, textAlign: 'center', backgroundColor: colors.glass,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderRadius: radii.pill, overflow: 'hidden',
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
  cardCopy: { flex: 1, gap: 2 },
  cardTitle: { ...type.subhead, color: colors.ink },
  cardMeta: { ...type.caption, color: colors.muted },
  pressed: { opacity: 0.8 },
});

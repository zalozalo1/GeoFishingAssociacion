import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TripMap } from '@/components/TripMap';
import { EmptyState, ErrorState, InlineError, LoadingState, ScreenHeader } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { useTripPointsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';
import type { TripPoint } from '@/types/models';

function TripPreview({ trip }: { trip: TripPoint }) {
  return <Pressable
    accessibilityHint="Opens this trip's full details"
    accessibilityLabel={`Open ${trip.spotName} trip`}
    accessibilityRole="button"
    onPress={() => router.push(`/trip/${trip.id}`)}
    style={({ pressed }) => [styles.preview, pressed && styles.pressed]}
  >
    <View style={[styles.previewIcon, !trip.isOwn && styles.previewIconShared]}>
      <Ionicons color={colors.white} name="fish" size={23} />
    </View>
    <View style={styles.previewText}>
      <Text numberOfLines={1} style={styles.previewTitle}>{trip.spotName}</Text>
      <Text numberOfLines={1} style={styles.previewMeta}>
        {trip.isOwn ? 'You' : trip.author.name} · {new Date(trip.startedAt).toLocaleDateString()} · {trip.catchCount} catches
      </Text>
    </View>
    <Ionicons color={colors.primary} name="chevron-forward" size={23} />
  </Pressable>;
}

export default function MapScreen() {
  const user = useAuthStore((state) => state.user);
  const tripsQuery = useTripPointsQuery(Boolean(user));
  const trips = useMemo(() => tripsQuery.data ?? [], [tripsQuery.data]);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const activeSelectedTripId = trips.some((trip) => trip.id === selectedTripId) ? selectedTripId : null;
  const selectedTrip = useMemo(
    () => trips.find((trip) => trip.id === activeSelectedTripId) ?? null,
    [activeSelectedTripId, trips],
  );

  if (!user) return null;
  if (tripsQuery.isPending) return <SafeAreaView edges={['top']} style={styles.safe}>
    <LoadingState label="Loading fishing spots" />
  </SafeAreaView>;
  if (tripsQuery.isError && !tripsQuery.data) return <SafeAreaView edges={['top']} style={styles.safe}>
    <ErrorState title="Map unavailable" body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} />
  </SafeAreaView>;

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <FlatList
      contentContainerStyle={styles.content}
      data={trips}
      keyboardShouldPersistTaps="handled"
      keyExtractor={(item) => item.id}
      refreshControl={<RefreshControl refreshing={tripsQuery.isRefetching}
        onRefresh={() => void tripsQuery.refetch()} tintColor={colors.primary} />}
      ListHeaderComponent={<View>
        <ScreenHeader
          eyebrow="Club fishing waters"
          title="Spot map"
          action={<View style={styles.countBadge}>
            <Ionicons color={colors.primaryDark} name="location" size={15} />
            <Text style={styles.countText}>{trips.length}</Text>
          </View>}
        />
        <TripMap
          onSelectTrip={(trip) => setSelectedTripId(trip.id)}
          selectedTripId={activeSelectedTripId}
          trips={trips}
        />
        {selectedTrip ? <TripPreview trip={selectedTrip} /> : <Text style={styles.mapHint}>
          {trips.length ? 'Tap a pin to preview that trip' : 'Fishing spots shared by the club will collect here'}
        </Text>}
        <View style={styles.listHeading}>
          <Text style={styles.listTitle}>Shared spots</Text>
          <Text style={styles.listSubtitle}>Every member&apos;s saved locations, newest first</Text>
        </View>
        {tripsQuery.isError ? <InlineError body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} /> : null}
      </View>}
      ListEmptyComponent={<EmptyState title="No fishing spots yet" body="When a member saves a trip with a location, its pin appears here." />}
      renderItem={({ item, index }) => <Pressable
        accessibilityHint="Selects this pin on the map"
        accessibilityLabel={`${item.spotName} by ${item.isOwn ? 'you' : item.author.name}, ${item.catchCount ?? 0} catches`}
        accessibilityRole="button"
        onPress={() => setSelectedTripId(item.id)}
        style={({ pressed }) => [styles.spotRow, item.id === activeSelectedTripId && styles.selectedRow, pressed && styles.pressed]}
      >
        <View style={[styles.markerNumber, item.id === activeSelectedTripId && styles.selectedMarkerNumber]}>
          <Text style={[styles.markerNumberText, item.id === activeSelectedTripId && styles.selectedMarkerNumberText]}>{index + 1}</Text>
        </View>
        <View style={styles.spotText}>
          <Text numberOfLines={1} style={styles.spotTitle}>{item.spotName}</Text>
          <Text numberOfLines={1} style={styles.spotMeta}>
            {item.isOwn ? 'You' : item.author.name} · {new Date(item.startedAt).toLocaleDateString()} · {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
          </Text>
        </View>
        <Pressable
          accessibilityLabel={`Open ${item.spotName} trip details`}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.push(`/trip/${item.id}`)}
          style={styles.openButton}
        >
          <Ionicons color={colors.primary} name="arrow-forward" size={20} />
        </Pressable>
      </Pressable>}
    />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: spacing.lg, paddingBottom: spacing.xl, flexGrow: 1 },
  countBadge: {
    minWidth: 52,
    height: 36,
    paddingHorizontal: 11,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  countText: { color: colors.primaryDark, fontWeight: '900' },
  previewIconShared: { backgroundColor: colors.navy },
  mapHint: { color: colors.muted, textAlign: 'center', marginTop: spacing.sm, fontSize: 13 },
  preview: {
    minHeight: 74,
    marginTop: -18,
    marginHorizontal: spacing.md,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.13,
    shadowRadius: 8,
    elevation: 4,
  },
  previewIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewText: { flex: 1, gap: 3 },
  previewTitle: { color: colors.ink, fontSize: 16, fontWeight: '900' },
  previewMeta: { color: colors.muted, fontSize: 13 },
  listHeading: { marginTop: spacing.lg, marginBottom: spacing.md, gap: 3 },
  listTitle: { color: colors.ink, fontSize: 20, fontWeight: '900' },
  listSubtitle: { color: colors.muted, fontSize: 13 },
  spotRow: {
    minHeight: 76,
    marginBottom: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  selectedRow: { borderColor: colors.primary, backgroundColor: '#F4FBF8' },
  markerNumber: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedMarkerNumber: { backgroundColor: colors.primary },
  markerNumberText: { color: colors.primaryDark, fontWeight: '900' },
  selectedMarkerNumberText: { color: colors.white },
  spotText: { flex: 1, gap: 4 },
  spotTitle: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  spotMeta: { color: colors.muted, fontSize: 12 },
  openButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primarySoft,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
});

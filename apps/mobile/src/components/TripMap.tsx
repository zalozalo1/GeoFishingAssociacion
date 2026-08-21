import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  OpenFreeMapView,
  type MapCoordinate,
  type OpenFreeMapHandle,
  type OpenFreeMapMarker,
} from '@/components/OpenFreeMapView';
import { ExpandableMapFrame } from '@/components/ExpandableMapFrame';
import { colors, spacing } from '@/constants/colors';
import type { TripPoint } from '@/types/models';

interface TripMapProps {
  trips: TripPoint[];
  selectedTripId: string | null;
  onSelectTrip: (trip: TripPoint) => void;
  height?: number;
}

function hasValidCoordinates(trip: TripPoint): boolean {
  return Number.isFinite(trip.latitude) && Number.isFinite(trip.longitude)
    && trip.latitude >= -90 && trip.latitude <= 90
    && trip.longitude >= -180 && trip.longitude <= 180;
}

export function TripMap({ trips, selectedTripId, onSelectTrip, height = 370 }: TripMapProps) {
  const [expanded, setExpanded] = useState(false);
  const locatedTrips = useMemo(() => trips.filter(hasValidCoordinates), [trips]);

  return <ExpandableMapFrame
    expanded={expanded}
    height={height}
    onExpandedChange={setExpanded}
    renderMap={() => <TripMapCanvas locatedTrips={locatedTrips} onSelectTrip={onSelectTrip} selectedTripId={selectedTripId} />}
    title="Saved fishing spots"
  />;
}

function TripMapCanvas({ locatedTrips, selectedTripId, onSelectTrip }: {
  locatedTrips: TripPoint[];
  selectedTripId: string | null;
  onSelectTrip: (trip: TripPoint) => void;
}) {
  const mapRef = useRef<OpenFreeMapHandle>(null);
  const markers = useMemo<OpenFreeMapMarker[]>(() => locatedTrips.map((trip) => ({
    id: trip.id,
    latitude: trip.latitude,
    longitude: trip.longitude,
    label: `${trip.spotName}, ${trip.catchCount ?? 0} catches, ${new Date(trip.startedAt).toLocaleDateString()}`,
    color: trip.id === selectedTripId ? colors.accent : colors.primary,
    selected: trip.id === selectedTripId,
  })), [locatedTrips, selectedTripId]);

  const focusCoordinates = useCallback((coordinates: MapCoordinate[]) => {
    mapRef.current?.focusCoordinates(coordinates);
  }, []);

  const fitAll = useCallback(() => {
    focusCoordinates(locatedTrips.map(({ latitude, longitude }) => ({ latitude, longitude })));
  }, [focusCoordinates, locatedTrips]);

  const recenter = useCallback(() => {
    const selected = locatedTrips.find((trip) => trip.id === selectedTripId);
    if (selected) focusCoordinates([{ latitude: selected.latitude, longitude: selected.longitude }]);
    else fitAll();
  }, [fitAll, focusCoordinates, locatedTrips, selectedTripId]);

  const selectMarker = useCallback((id: string) => {
    const trip = locatedTrips.find((item) => item.id === id);
    if (trip) onSelectTrip(trip);
  }, [locatedTrips, onSelectTrip]);

  useEffect(() => { fitAll(); }, [fitAll]);

  return <View style={styles.map}>
    <OpenFreeMapView
      ref={mapRef}
      accessibilityLabel={`Map with ${locatedTrips.length} saved fishing ${locatedTrips.length === 1 ? 'spot' : 'spots'}`}
      markers={markers}
      onMarkerPress={selectMarker}
    />
    {locatedTrips.length ? <View style={styles.controls}>
      <Pressable
        accessibilityHint="Shows every saved fishing spot"
        accessibilityLabel="Fit all fishing spots"
        accessibilityRole="button"
        hitSlop={8}
        onPress={fitAll}
        style={({ pressed }) => [styles.control, pressed && styles.pressed]}
      >
        <Ionicons color={colors.primaryDark} name="scan" size={21} />
      </Pressable>
      <Pressable
        accessibilityHint={selectedTripId ? 'Centers the selected fishing spot' : 'Centers all fishing spots'}
        accessibilityLabel="Recenter map"
        accessibilityRole="button"
        hitSlop={8}
        onPress={recenter}
        style={({ pressed }) => [styles.control, pressed && styles.pressed]}
      >
        <Ionicons color={colors.primaryDark} name="locate" size={22} />
      </Pressable>
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  map: { flex: 1 },
  controls: { position: 'absolute', top: spacing.sm, left: spacing.sm, flexDirection: 'row', gap: spacing.sm },
  control: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#102A2E',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 5,
    elevation: 3,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
});

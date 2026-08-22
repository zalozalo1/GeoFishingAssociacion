import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';

import {
  OpenFreeMapView,
  type MapCoordinate,
  type OpenFreeMapHandle,
  type OpenFreeMapMarker,
} from '@/components/OpenFreeMapView';
import { ExpandableMapFrame } from '@/components/ExpandableMapFrame';
import { MapSearchBar } from '@/components/MapSearchBar';
import { colors, spacing } from '@/constants/colors';
import { useUserLocation } from '@/hooks/use-user-location';
import type { PlaceResult } from '@/services/geocoding';
import type { TripPoint } from '@/types/models';

const SEARCH_MARKER_ID = 'searched-place';
const USER_LOCATION_ZOOM = 15.5;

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
  const [place, setPlace] = useState<PlaceResult | null>(null);
  const locatedTrips = useMemo(() => trips.filter(hasValidCoordinates), [trips]);

  return <ExpandableMapFrame
    expanded={expanded}
    height={height}
    onExpandedChange={setExpanded}
    renderMap={(isExpanded) => <TripMapCanvas
      compact={!isExpanded}
      compactHeight={height}
      locatedTrips={locatedTrips}
      onSelectPlace={setPlace}
      onSelectTrip={onSelectTrip}
      place={place}
      selectedTripId={selectedTripId}
    />}
    title="Saved fishing spots"
  />;
}

function TripMapCanvas({ compact, compactHeight, locatedTrips, place, selectedTripId, onSelectPlace, onSelectTrip }: {
  compact: boolean;
  compactHeight: number;
  locatedTrips: TripPoint[];
  place: PlaceResult | null;
  selectedTripId: string | null;
  onSelectPlace: (place: PlaceResult | null) => void;
  onSelectTrip: (trip: TripPoint) => void;
}) {
  const mapRef = useRef<OpenFreeMapHandle>(null);
  // Leaving the tab shuts the position watcher down instead of holding the GPS open in the background.
  const userLocation = useUserLocation(useIsFocused());
  /** Set once the user searches or locates themselves, so a trips refetch stops yanking the camera back. */
  const manualFocusRef = useRef(false);

  const markers = useMemo<OpenFreeMapMarker[]>(() => {
    const tripMarkers = locatedTrips.map((trip) => ({
      id: trip.id,
      latitude: trip.latitude,
      longitude: trip.longitude,
      label: `${trip.spotName}, ${trip.catchCount ?? 0} catches, ${new Date(trip.startedAt).toLocaleDateString()}`,
      color: trip.id === selectedTripId ? colors.accent : colors.primary,
      selected: trip.id === selectedTripId,
    }));
    if (!place) return tripMarkers;
    return [...tripMarkers, {
      id: SEARCH_MARKER_ID,
      latitude: place.latitude,
      longitude: place.longitude,
      label: place.description ? `${place.name}, ${place.description}` : place.name,
      color: colors.coral,
      selected: true,
    }];
  }, [locatedTrips, place, selectedTripId]);

  const focusCoordinates = useCallback((coordinates: MapCoordinate[], singleMarkerZoom?: number) => {
    mapRef.current?.focusCoordinates(coordinates, singleMarkerZoom);
  }, []);

  const fitAll = useCallback(() => {
    focusCoordinates(locatedTrips.map(({ latitude, longitude }) => ({ latitude, longitude })));
  }, [focusCoordinates, locatedTrips]);

  const focusPlace = useCallback((target: PlaceResult) => {
    if (target.bounds) {
      focusCoordinates([
        { latitude: target.bounds.north, longitude: target.bounds.west },
        { latitude: target.bounds.south, longitude: target.bounds.east },
      ]);
      return;
    }
    focusCoordinates([{ latitude: target.latitude, longitude: target.longitude }], 14);
  }, [focusCoordinates]);

  const showEverything = useCallback(() => {
    manualFocusRef.current = false;
    fitAll();
  }, [fitAll]);

  const recenter = useCallback(() => {
    const selected = locatedTrips.find((trip) => trip.id === selectedTripId);
    if (selected) focusCoordinates([{ latitude: selected.latitude, longitude: selected.longitude }]);
    else showEverything();
  }, [focusCoordinates, locatedTrips, selectedTripId, showEverything]);

  const selectMarker = useCallback((id: string) => {
    const trip = locatedTrips.find((item) => item.id === id);
    if (trip) onSelectTrip(trip);
  }, [locatedTrips, onSelectTrip]);

  const selectPlace = useCallback((next: PlaceResult | null) => {
    manualFocusRef.current = Boolean(next);
    onSelectPlace(next);
  }, [onSelectPlace]);

  const goToMyLocation = useCallback(() => {
    void (async () => {
      const outcome = await userLocation.enable();
      if (outcome.kind === 'located') {
        manualFocusRef.current = true;
        focusCoordinates([outcome.fix], USER_LOCATION_ZOOM);
        return;
      }
      if (outcome.kind === 'denied') {
        Alert.alert('Location is off', 'Allow location access for GeoFishing to show where you are on the map.');
        return;
      }
      Alert.alert('Could not find you', 'Your device did not report a position. Try again with a clearer view of the sky.');
    })();
  }, [focusCoordinates, userLocation]);

  useEffect(() => {
    if (place) focusPlace(place);
    else if (!manualFocusRef.current) fitAll();
  }, [fitAll, focusPlace, place]);

  const locating = userLocation.status === 'locating';
  const tracking = Boolean(userLocation.fix);

  return <View style={styles.map}>
    <OpenFreeMapView
      ref={mapRef}
      accessibilityLabel={`Map with ${locatedTrips.length} saved fishing ${locatedTrips.length === 1 ? 'spot' : 'spots'}`}
      markers={markers}
      onMarkerPress={selectMarker}
      userLocation={userLocation.fix}
    />
    <MapSearchBar
      bias={userLocation.fix ?? locatedTrips[0] ?? null}
      maxResultsHeight={compact ? Math.max(120, compactHeight - 130) : 320}
      onSelectPlace={selectPlace}
    />
    <Pressable
      accessibilityHint="Centers the map on your current position"
      accessibilityLabel="Show my location"
      accessibilityRole="button"
      accessibilityState={{ busy: locating }}
      hitSlop={8}
      onPress={goToMyLocation}
      style={({ pressed }) => [styles.control, styles.locate, compact && styles.compactLocate, pressed && styles.pressed]}
    >
      {locating
        ? <ActivityIndicator color={colors.primaryDark} size="small" />
        : <Ionicons color={tracking ? '#1A73E8' : colors.primaryDark} name={tracking ? 'navigate' : 'navigate-outline'} size={21} />}
    </Pressable>
    {locatedTrips.length ? <View style={styles.controls}>
      <Pressable
        accessibilityHint="Shows every saved fishing spot"
        accessibilityLabel="Fit all fishing spots"
        accessibilityRole="button"
        hitSlop={8}
        onPress={showEverything}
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
  // Sits clear of the trip preview card that overlaps the bottom edge of the compact frame.
  controls: { position: 'absolute', zIndex: 5, bottom: 26, left: spacing.sm, flexDirection: 'row', gap: spacing.sm },
  locate: { position: 'absolute', zIndex: 5, top: spacing.sm, right: spacing.sm },
  compactLocate: { top: 66 },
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

import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';

import {
  OpenFreeMapView,
  type MapCoordinate,
  type MapViewportReport,
  type OpenFreeMapHandle,
  type OpenFreeMapMarker,
} from '@/components/OpenFreeMapView';
import { ExpandableMapFrame } from '@/components/ExpandableMapFrame';
import { MapSearchBar } from '@/components/MapSearchBar';
import { colors, radii, shadow, spacing } from '@/constants/theme';
import { useUserLocation } from '@/hooks/use-user-location';
import type { PlaceResult } from '@/services/geocoding';
import type { TripPoint } from '@/types/models';

const SEARCH_MARKER_ID = 'searched-place';
const USER_LOCATION_ZOOM = 15.5;
/** Clears the spot carousel that rides along the bottom of a full-bleed map. */
const FILL_CONTROL_INSET = 104;

interface TripMapProps {
  trips: TripPoint[];
  selectedTripId: string | null;
  onSelectTrip: (trip: TripPoint) => void;
  height?: number;
  /** Fills the parent instead of sitting in a fixed frame, for a map-led screen. */
  fill?: boolean;
  /** Reports the window the camera settled on, for a screen that loads spots by region. */
  onViewportChange?: (viewport: MapViewportReport) => void;
}

function hasValidCoordinates(trip: TripPoint): boolean {
  return Number.isFinite(trip.latitude) && Number.isFinite(trip.longitude)
    && trip.latitude >= -90 && trip.latitude <= 90
    && trip.longitude >= -180 && trip.longitude <= 180;
}

export function TripMap({
  trips, selectedTripId, onSelectTrip, height = 370, fill = false, onViewportChange,
}: TripMapProps) {
  const [expanded, setExpanded] = useState(false);
  const [place, setPlace] = useState<PlaceResult | null>(null);
  const locatedTrips = useMemo(() => trips.filter(hasValidCoordinates), [trips]);

  // A full-bleed map is already as large as the screen allows, so it skips the frame and
  // its expand control entirely.
  if (fill) return <TripMapCanvas
    bottomInset={FILL_CONTROL_INSET}
    compact={false}
    compactHeight={height}
    locatedTrips={locatedTrips}
    onSelectPlace={setPlace}
    onSelectTrip={onSelectTrip}
    onViewportChange={onViewportChange}
    place={place}
    selectedTripId={selectedTripId}
  />;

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
      onViewportChange={onViewportChange}
      place={place}
      selectedTripId={selectedTripId}
    />}
    title="Saved fishing spots"
  />;
}

function TripMapCanvas({
  compact, compactHeight, locatedTrips, place, selectedTripId, onSelectPlace, onSelectTrip,
  onViewportChange, bottomInset = 26,
}: {
  compact: boolean;
  compactHeight: number;
  bottomInset?: number;
  locatedTrips: TripPoint[];
  place: PlaceResult | null;
  selectedTripId: string | null;
  onSelectPlace: (place: PlaceResult | null) => void;
  onSelectTrip: (trip: TripPoint) => void;
  onViewportChange?: (viewport: MapViewportReport) => void;
}) {
  const mapRef = useRef<OpenFreeMapHandle>(null);
  // Leaving the tab shuts the position watcher down instead of holding the GPS open in the background.
  const userLocation = useUserLocation(useIsFocused());

  const markers = useMemo<OpenFreeMapMarker[]>(() => {
    const tripMarkers = locatedTrips.map((trip) => ({
      id: trip.id,
      latitude: trip.latitude,
      longitude: trip.longitude,
      label: `${trip.spotName}, ${new Date(trip.startedAt).toLocaleDateString()}`,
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

  const recenter = useCallback(() => {
    const selected = locatedTrips.find((trip) => trip.id === selectedTripId);
    if (selected) focusCoordinates([{ latitude: selected.latitude, longitude: selected.longitude }]);
    else fitAll();
  }, [fitAll, focusCoordinates, locatedTrips, selectedTripId]);

  const selectMarker = useCallback((id: string) => {
    const trip = locatedTrips.find((item) => item.id === id);
    if (trip) onSelectTrip(trip);
  }, [locatedTrips, onSelectTrip]);

  const goToMyLocation = useCallback(() => {
    void (async () => {
      const outcome = await userLocation.enable();
      if (outcome.kind === 'located') {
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

  // Only a searched place moves the camera on its own. Refitting whenever the spot list
  // changes would fight a map that loads by region: each fit moves the camera, which loads
  // another region, which fits again. Framing everything is a button now, not a reflex.
  useEffect(() => {
    if (place) focusPlace(place);
  }, [focusPlace, place]);

  // Choosing a spot -- from a marker, the list, or the carousel -- brings the camera to it
  // once. Re-running on every trips refetch would fight the member for the viewport.
  const focusedSelectionRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedTripId || selectedTripId === focusedSelectionRef.current) return;
    focusedSelectionRef.current = selectedTripId;
    const selected = locatedTrips.find((trip) => trip.id === selectedTripId);
    if (!selected) return;
    focusCoordinates([{ latitude: selected.latitude, longitude: selected.longitude }], 13);
  }, [focusCoordinates, locatedTrips, selectedTripId]);

  const locating = userLocation.status === 'locating';
  const tracking = Boolean(userLocation.fix);

  return <View style={styles.map}>
    <OpenFreeMapView
      ref={mapRef}
      accessibilityLabel={`Map with ${locatedTrips.length} saved fishing ${locatedTrips.length === 1 ? 'spot' : 'spots'}`}
      markers={markers}
      onMarkerPress={selectMarker}
      onViewportChange={onViewportChange}
      userLocation={userLocation.fix}
    />
    <MapSearchBar
      bias={userLocation.fix ?? locatedTrips[0] ?? null}
      maxResultsHeight={compact ? Math.max(120, compactHeight - 130) : 320}
      onSelectPlace={onSelectPlace}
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
    {locatedTrips.length ? <View style={[styles.controls, { bottom: bottomInset }]}>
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
  // Sits clear of whatever rides along the bottom edge: a preview card, or the spot carousel.
  controls: { position: 'absolute', zIndex: 5, left: spacing.md, flexDirection: 'row', gap: spacing.sm },
  locate: { position: 'absolute', zIndex: 5, top: spacing.md, right: spacing.md },
  compactLocate: { top: 68 },
  control: {
    width: 44, height: 44, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.glass, ...shadow.md,
  },
  pressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
});

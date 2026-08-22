import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  OpenFreeMapView,
  type OpenFreeMapHandle,
  type OpenFreeMapMarker,
} from '@/components/OpenFreeMapView';
import { ExpandableMapFrame } from '@/components/ExpandableMapFrame';
import { MapSearchBar } from '@/components/MapSearchBar';
import { colors, radii, spacing } from '@/constants/colors';
import { useUserLocation } from '@/hooks/use-user-location';
import type { PlaceResult } from '@/services/geocoding';

const USER_LOCATION_ZOOM = 15.5;

export interface LocationCoordinates {
  latitude: number;
  longitude: number;
}

interface LocationPickerMapProps {
  latitude: number | null;
  longitude: number | null;
  onLocationChange: (coords: LocationCoordinates) => void;
  height?: number;
  editable?: boolean;
}

export function LocationPickerMap({
  latitude,
  longitude,
  onLocationChange,
  height = 260,
  editable = true,
}: LocationPickerMapProps) {
  const [expanded, setExpanded] = useState(false);
  const coordinate = useMemo(
    () => latitude == null || longitude == null ? null : { latitude, longitude },
    [latitude, longitude],
  );
  const markers = useMemo<OpenFreeMapMarker[]>(() => coordinate ? [{
    ...coordinate,
    id: 'selected-location',
    label: editable ? 'Selected fishing spot. Drag to adjust it.' : 'Saved fishing spot.',
    color: colors.primary,
    draggable: editable,
    selected: true,
  }] : [], [coordinate, editable]);

  return <ExpandableMapFrame
    expanded={expanded}
    height={height}
    onExpandedChange={setExpanded}
    renderMap={(isExpanded) => <LocationMapCanvas
      compact={!isExpanded}
      compactHeight={height}
      coordinate={coordinate}
      editable={editable}
      markers={markers}
      onLocationChange={onLocationChange}
    />}
    title={editable ? 'Choose fishing spot' : 'Fishing spot'}
  />;
}

function LocationMapCanvas({ compact, compactHeight, coordinate, editable, markers, onLocationChange }: {
  compact: boolean;
  compactHeight: number;
  coordinate: LocationCoordinates | null;
  editable: boolean;
  markers: OpenFreeMapMarker[];
  onLocationChange: (coords: LocationCoordinates) => void;
}) {
  const mapRef = useRef<OpenFreeMapHandle>(null);
  // Leaving the screen shuts the position watcher down instead of holding the GPS open in the background.
  const userLocation = useUserLocation(useIsFocused());

  useEffect(() => { if (coordinate) mapRef.current?.focusCoordinates([coordinate], 14); }, [coordinate]);

  const selectPlace = useCallback((place: PlaceResult | null) => {
    if (place) onLocationChange({ latitude: place.latitude, longitude: place.longitude });
  }, [onLocationChange]);

  const goToMyLocation = useCallback(() => {
    void (async () => {
      const outcome = await userLocation.enable();
      if (outcome.kind === 'located') {
        mapRef.current?.focusCoordinates([outcome.fix], USER_LOCATION_ZOOM);
        return;
      }
      if (outcome.kind === 'denied') {
        Alert.alert('Location is off', 'Allow location access for GeoFishing to show where you are on the map.');
        return;
      }
      Alert.alert('Could not find you', 'Your device did not report a position. Try again with a clearer view of the sky.');
    })();
  }, [userLocation]);

  const locating = userLocation.status === 'locating';
  const tracking = Boolean(userLocation.fix);

  return <>
    <OpenFreeMapView
      ref={mapRef}
      accessibilityLabel={editable
        ? 'Fishing spot map. Tap anywhere to choose a location.'
        : 'Map showing the saved fishing spot.'}
      markers={markers}
      onMapPress={editable ? onLocationChange : undefined}
      onMarkerDragEnd={editable ? (_id, nextCoordinate) => onLocationChange(nextCoordinate) : undefined}
      userLocation={userLocation.fix}
    />
    {editable ? <MapSearchBar
      bias={userLocation.fix ?? coordinate}
      maxResultsHeight={compact ? Math.max(110, compactHeight - 100) : 320}
      onSelectPlace={selectPlace}
      placeholder="Search a lake, river or town"
    /> : null}
    <Pressable
      accessibilityHint="Centers the map on your current position"
      accessibilityLabel="Show my location"
      accessibilityRole="button"
      accessibilityState={{ busy: locating }}
      hitSlop={8}
      onPress={goToMyLocation}
      style={({ pressed }) => [
        styles.locate,
        compact && (editable ? styles.compactEditableLocate : styles.compactLocate),
        pressed && styles.pressed,
      ]}
    >
      {locating
        ? <ActivityIndicator color={colors.primaryDark} size="small" />
        : <Ionicons color={tracking ? '#1A73E8' : colors.primaryDark} name={tracking ? 'navigate' : 'navigate-outline'} size={20} />}
    </Pressable>
    <View pointerEvents="none" style={styles.hint}>
      <Ionicons color={colors.primaryDark} name="locate" size={16} />
      <Text style={styles.hintText}>{editable
        ? coordinate ? 'Tap or drag the pin to adjust' : 'Tap the map to place your fishing spot'
        : 'Saved fishing location'}</Text>
    </View>
  </>;
}

const styles = StyleSheet.create({
  hint: {
    position: 'absolute',
    bottom: spacing.sm,
    left: spacing.sm,
    right: spacing.sm,
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  hintText: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  locate: {
    position: 'absolute',
    zIndex: 5,
    top: spacing.sm,
    right: spacing.sm,
    width: 44,
    height: 44,
    borderRadius: 22,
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
  compactLocate: { right: 66 },
  compactEditableLocate: { top: 64 },
  pressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
});

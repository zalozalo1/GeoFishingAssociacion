import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  OpenFreeMapView,
  type OpenFreeMapHandle,
  type OpenFreeMapMarker,
} from '@/components/OpenFreeMapView';
import { colors, radii, spacing } from '@/constants/colors';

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
  const mapRef = useRef<OpenFreeMapHandle>(null);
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

  useEffect(() => {
    if (coordinate) mapRef.current?.focusCoordinates([coordinate], 14);
  }, [coordinate]);

  return <View style={[styles.frame, { height }]}>
    <OpenFreeMapView
      ref={mapRef}
      accessibilityLabel={editable
        ? 'Fishing spot map. Tap anywhere to choose a location.'
        : 'Map showing the saved fishing spot.'}
      markers={markers}
      onMapPress={editable ? onLocationChange : undefined}
      onMarkerDragEnd={editable ? (_id, nextCoordinate) => onLocationChange(nextCoordinate) : undefined}
    />
    <View pointerEvents="none" style={styles.hint}>
      <Ionicons color={colors.primaryDark} name="locate" size={16} />
      <Text style={styles.hintText}>{editable
        ? coordinate ? 'Tap or drag the pin to adjust' : 'Tap the map to place your fishing spot'
        : 'Saved fishing location'}</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#DCEEEA',
  },
  hint: {
    position: 'absolute',
    top: spacing.sm,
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
});

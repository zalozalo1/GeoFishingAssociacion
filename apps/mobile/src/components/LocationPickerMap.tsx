import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  OpenFreeMapView,
  type OpenFreeMapHandle,
  type OpenFreeMapMarker,
} from '@/components/OpenFreeMapView';
import { ExpandableMapFrame } from '@/components/ExpandableMapFrame';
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
    renderMap={(isExpanded) => <>
      <LocationMapCanvas coordinate={coordinate} editable={editable} markers={markers} onLocationChange={onLocationChange} />
      <View pointerEvents="none" style={[styles.hint, !isExpanded && styles.compactHint]}>
        <Ionicons color={colors.primaryDark} name="locate" size={16} />
        <Text style={styles.hintText}>{editable
          ? coordinate ? 'Tap or drag the pin to adjust' : 'Tap the map to place your fishing spot'
          : 'Saved fishing location'}</Text>
      </View>
    </>}
    title={editable ? 'Choose fishing spot' : 'Fishing spot'}
  />;
}

function LocationMapCanvas({ coordinate, editable, markers, onLocationChange }: {
  coordinate: LocationCoordinates | null;
  editable: boolean;
  markers: OpenFreeMapMarker[];
  onLocationChange: (coords: LocationCoordinates) => void;
}) {
  const mapRef = useRef<OpenFreeMapHandle>(null);
  useEffect(() => { if (coordinate) mapRef.current?.focusCoordinates([coordinate], 14); }, [coordinate]);
  return <OpenFreeMapView
    ref={mapRef}
    accessibilityLabel={editable
      ? 'Fishing spot map. Tap anywhere to choose a location.'
      : 'Map showing the saved fishing spot.'}
    markers={markers}
    onMapPress={editable ? onLocationChange : undefined}
    onMarkerDragEnd={editable ? (_id, nextCoordinate) => onLocationChange(nextCoordinate) : undefined}
  />;
}

const styles = StyleSheet.create({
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
  compactHint: { right: 68, justifyContent: 'flex-start' },
  hintText: { color: colors.ink, fontSize: 13, fontWeight: '700' },
});

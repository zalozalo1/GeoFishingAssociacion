import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { MapCoordinate } from '@/components/OpenFreeMapView';
import { colors, radii, shadow, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { GeocodingError, MIN_PLACE_QUERY_LENGTH, searchPlaces, type PlaceResult } from '@/services/geocoding';

const DEBOUNCE_MS = 350;

interface MapSearchBarProps {
  /** Ranks matches near this point first; changing it never re-runs the current search. */
  bias?: MapCoordinate | null;
  maxResultsHeight?: number;
  placeholder?: string;
  onSelectPlace: (place: PlaceResult | null) => void;
}

type SearchPhase = 'idle' | 'searching' | 'done' | 'error';

export function MapSearchBar({
  bias = null,
  maxResultsHeight = 240,
  placeholder,
  onSelectPlace,
}: MapSearchBarProps) {
  const { t } = useTranslation();
  const resolvedPlaceholder = placeholder ?? t('Search lakes, rivers or towns');
  const [query, setQuery] = useState('');
  /** The text the debounced lookup runs on. Picking a result rewrites the box without re-searching. */
  const [pendingQuery, setPendingQuery] = useState('');
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [phase, setPhase] = useState<SearchPhase>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [listVisible, setListVisible] = useState(false);
  const biasRef = useRef(bias);

  useEffect(() => { biasRef.current = bias; }, [bias]);

  useEffect(() => {
    if (pendingQuery.length < MIN_PLACE_QUERY_LENGTH) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchPlaces(pendingQuery, {
        latitude: biasRef.current?.latitude,
        longitude: biasRef.current?.longitude,
        signal: controller.signal,
      })
        .then((places) => {
          if (controller.signal.aborted) return;
          setResults(places);
          setPhase('done');
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setResults([]);
          setErrorMessage(error instanceof GeocodingError ? error.message : t('Place search failed. Try again.'));
          setPhase('error');
        });
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [pendingQuery, t]);

  const changeQuery = (next: string) => {
    const trimmed = next.trim();
    setQuery(next);
    setPendingQuery(trimmed);
    setListVisible(true);
    if (trimmed.length >= MIN_PLACE_QUERY_LENGTH) {
      setPhase('searching');
      return;
    }
    setResults([]);
    setPhase('idle');
  };

  const clear = () => {
    setQuery('');
    setPendingQuery('');
    setResults([]);
    setPhase('idle');
    setListVisible(false);
    onSelectPlace(null);
  };

  const select = (place: PlaceResult) => {
    setQuery(place.name);
    setPhase('done');
    setListVisible(false);
    Keyboard.dismiss();
    onSelectPlace(place);
  };

  // Matches stay on screen while the next lookup runs, so the list does not blink away between keystrokes.
  const showList = listVisible && (results.length > 0 || phase === 'done' || phase === 'error');

  return <View style={styles.wrap}>
    <View style={styles.bar}>
      <Ionicons color={colors.muted} name="search" size={19} />
      <TextInput
        accessibilityLabel={t('Search for a place')}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="never"
        onChangeText={changeQuery}
        onFocus={() => setListVisible(true)}
        placeholder={resolvedPlaceholder}
        placeholderTextColor={colors.muted}
        returnKeyType="search"
        style={styles.input}
        value={query}
      />
      {phase === 'searching' ? <ActivityIndicator color={colors.primary} size="small" /> : null}
      {query ? <Pressable
        accessibilityLabel={t('Clear place search')}
        accessibilityRole="button"
        hitSlop={10}
        onPress={clear}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <Ionicons color={colors.muted} name="close-circle" size={20} />
      </Pressable> : null}
    </View>

    {showList ? <View style={[styles.results, { maxHeight: maxResultsHeight }]}>
      {phase === 'error' ? <View style={styles.message}>
        <Ionicons color={colors.danger} name="alert-circle-outline" size={17} />
        <Text style={styles.messageText}>{errorMessage}</Text>
      </View> : null}
      {phase === 'done' && !results.length ? <View style={styles.message}>
        <Ionicons color={colors.muted} name="telescope-outline" size={17} />
        <Text style={styles.messageText}>{t('No places match “%{query}”', { query: query.trim() })}</Text>
      </View> : null}
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {results.map((place, index) => <Pressable
          accessibilityHint={t('Shows this place on the map')}
          accessibilityLabel={place.description ? `${place.name}, ${place.description}` : place.name}
          accessibilityRole="button"
          key={place.id}
          onPress={() => select(place)}
          style={({ pressed }) => [styles.result, index > 0 && styles.dividedResult, pressed && styles.resultPressed]}
        >
          <Ionicons color={colors.primaryDark} name="location-outline" size={19} />
          <View style={styles.resultCopy}>
            <Text numberOfLines={1} style={styles.resultName}>{place.name}</Text>
            {place.description ? <Text numberOfLines={1} style={styles.resultMeta}>{place.description}</Text> : null}
          </View>
        </Pressable>)}
      </ScrollView>
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  // The right inset keeps clear of the round control parked in that corner: expand, or locate on a full-screen map.
  wrap: { position: 'absolute', zIndex: 10, top: spacing.md, left: spacing.md, right: 68, gap: spacing.sm },
  bar: {
    minHeight: 46, paddingHorizontal: spacing.md, borderRadius: radii.pill,
    backgroundColor: colors.glass, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    ...shadow.md,
  },
  input: { flex: 1, minHeight: 44, color: colors.ink, ...type.bodyStrong },
  results: {
    overflow: 'hidden', borderRadius: radii.lg, backgroundColor: colors.surface, ...shadow.md,
  },
  message: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.md,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  messageText: { flex: 1, ...type.caption, fontWeight: '600', color: colors.inkSoft },
  result: {
    minHeight: 54, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
  },
  dividedResult: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSoft },
  resultPressed: { backgroundColor: colors.primaryFaint },
  resultCopy: { flex: 1, gap: 2 },
  resultName: { ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  resultMeta: { ...type.caption, color: colors.muted },
  pressed: { opacity: 0.6 },
});

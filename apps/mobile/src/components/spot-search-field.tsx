import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, radii, shadow, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import {
  GeocodingError,
  MIN_PLACE_QUERY_LENGTH,
  searchFishingSpots,
  type PlaceResult,
} from '@/services/geocoding';

/** One typed word settles before it becomes a request to the public geocoder. */
const DEBOUNCE_MS = 350;
const RESULT_LIMIT = 7;

type SearchPhase = 'idle' | 'searching' | 'done' | 'error';

interface SpotSearchFieldProps {
  value: string;
  onChangeText: (value: string) => void;
  /** Called when a match is chosen, so the form can move the pin to it. */
  onSelectPlace: (place: PlaceResult) => void;
  /** Ranks matches near this point first; changing it never re-runs the current search. */
  bias?: { latitude: number; longitude: number } | null;
  label?: string;
  placeholder?: string;
}

function placeIcon(place: PlaceResult): keyof typeof Ionicons.glyphMap {
  return place.kind === 'water' ? 'water-outline' : 'location-outline';
}

/**
 * The fishing spot field: a search over the world's water, and a plain text box.
 *
 * Rivers, lakes, reservoirs, seas and marinas come from OpenStreetMap through the same
 * geocoder the map search already uses, filtered down to water features so a search for
 * "Rioni" offers the river rather than the district. Nothing is required of the member,
 * though: whatever they type stands on its own, because a favourite bend in a river often
 * has a name only they use. Picking a match also drops the map pin, so the spot's name and
 * its coordinates cannot disagree.
 */
export function SpotSearchField({
  value,
  onChangeText,
  onSelectPlace,
  bias = null,
  label,
  placeholder,
}: SpotSearchFieldProps) {
  const { t } = useTranslation();
  const resolvedLabel = label ?? t('Fishing spot');
  const resolvedPlaceholder = placeholder ?? t('Search a river, lake, reservoir or sea');
  /** The text the debounced lookup runs on. Picking a match rewrites the box without re-searching. */
  const [pendingQuery, setPendingQuery] = useState('');
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [phase, setPhase] = useState<SearchPhase>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [listVisible, setListVisible] = useState(false);
  const [focused, setFocused] = useState(false);
  const biasRef = useRef(bias);

  useEffect(() => { biasRef.current = bias; }, [bias]);

  useEffect(() => {
    if (pendingQuery.length < MIN_PLACE_QUERY_LENGTH) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchFishingSpots(pendingQuery, {
        latitude: biasRef.current?.latitude,
        longitude: biasRef.current?.longitude,
        limit: RESULT_LIMIT,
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
          setErrorMessage(error instanceof GeocodingError ? error.message : t('Spot search failed. Type the name instead.'));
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
    onChangeText(next);
    setPendingQuery(trimmed);
    setListVisible(true);
    if (trimmed.length >= MIN_PLACE_QUERY_LENGTH) {
      setPhase('searching');
      return;
    }
    setResults([]);
    setPhase('idle');
  };

  const select = (place: PlaceResult) => {
    onChangeText(place.name);
    setPendingQuery(place.name);
    setPhase('done');
    setListVisible(false);
    Keyboard.dismiss();
    onSelectPlace(place);
  };

  const clear = () => {
    onChangeText('');
    setPendingQuery('');
    setResults([]);
    setPhase('idle');
    setListVisible(false);
  };

  // Matches stay on screen while the next lookup runs, so the list does not blink away
  // between keystrokes.
  const showList = listVisible && (results.length > 0 || phase === 'done' || phase === 'error');

  return <View style={styles.wrap}>
    <Text style={styles.label}>{resolvedLabel}</Text>
    <View style={[styles.inputShell, focused && styles.inputShellFocused]}>
      <Ionicons color={focused ? colors.primary : colors.faint} name="search" size={19} />
      <TextInput
        accessibilityHint={t('Search for a place to fish, or type any name you use for it')}
        accessibilityLabel={resolvedLabel}
        autoCorrect={false}
        onBlur={() => setFocused(false)}
        onChangeText={changeQuery}
        onFocus={() => { setFocused(true); setListVisible(true); }}
        placeholder={resolvedPlaceholder}
        placeholderTextColor={colors.faint}
        returnKeyType="search"
        style={styles.input}
        value={value}
      />
      {phase === 'searching' ? <ActivityIndicator color={colors.primary} size="small" /> : null}
      {value ? <Pressable
        accessibilityLabel={t('Clear the fishing spot')}
        accessibilityRole="button"
        hitSlop={10}
        onPress={clear}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <Ionicons color={colors.muted} name="close-circle" size={20} />
      </Pressable> : null}
    </View>

    {showList ? <View style={styles.results}>
      {phase === 'error' ? <View style={styles.message}>
        <Ionicons color={colors.danger} name="alert-circle-outline" size={17} />
        <Text style={styles.messageText}>{errorMessage}</Text>
      </View> : null}
      {phase === 'done' && !results.length ? <View style={styles.message}>
        <Ionicons color={colors.muted} name="telescope-outline" size={17} />
        <Text style={styles.messageText}>
          {t('No places match “%{query}”. Keep the name you typed and drop the pin on the map.', {
            query: value.trim(),
          })}
        </Text>
      </View> : null}
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={styles.resultScroll}>
        {results.map((place, index) => <Pressable
          accessibilityHint={t('Uses this place as the spot and moves the map pin to it')}
          accessibilityLabel={place.description ? `${place.name}, ${place.description}` : place.name}
          accessibilityRole="button"
          key={place.id}
          onPress={() => select(place)}
          style={({ pressed }) => [styles.result, index > 0 && styles.dividedResult, pressed && styles.resultPressed]}
        >
          <View style={[styles.resultIcon, place.kind === 'water' && styles.waterIcon]}>
            <Ionicons color={place.kind === 'water' ? colors.primaryDark : colors.muted} name={placeIcon(place)} size={18} />
          </View>
          <View style={styles.resultCopy}>
            <Text numberOfLines={1} style={styles.resultName}>{place.name}</Text>
            {place.description ? <Text numberOfLines={1} style={styles.resultMeta}>{place.description}</Text> : null}
          </View>
        </Pressable>)}
      </ScrollView>
    </View> : null}
    <Text style={styles.hint}>{t('Pick a place to move the map pin, or just type the name you use.')}</Text>
  </View>;
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs, marginBottom: spacing.md },
  label: { ...type.callout, fontWeight: '700', color: colors.inkSoft },
  inputShell: {
    minHeight: 50, borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surface, paddingHorizontal: spacing.md,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  inputShellFocused: { borderColor: colors.primary, backgroundColor: colors.white },
  input: { flex: 1, minHeight: 46, color: colors.ink, ...type.body, fontSize: 16 },
  results: {
    overflow: 'hidden', borderRadius: radii.md, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.borderSoft, ...shadow.md,
  },
  resultScroll: { maxHeight: 260 },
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
  resultIcon: {
    width: 34, height: 34, borderRadius: radii.sm, backgroundColor: colors.surfaceSunken,
    alignItems: 'center', justifyContent: 'center',
  },
  waterIcon: { backgroundColor: colors.water },
  resultCopy: { flex: 1, gap: 2 },
  resultName: { ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  resultMeta: { ...type.caption, color: colors.muted },
  hint: { ...type.caption, color: colors.muted },
  pressed: { opacity: 0.6 },
});

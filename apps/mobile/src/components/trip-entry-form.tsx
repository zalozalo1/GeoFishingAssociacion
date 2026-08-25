import { Ionicons } from '@expo/vector-icons';
import { useNetInfo } from '@react-native-community/netinfo';
import DateTimePicker from '@react-native-community/datetimepicker';
import { randomUUID } from 'expo-crypto';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { BaitPicker } from '@/components/bait-picker';
import { CompanionsPicker } from '@/components/companions-picker';
import { SpotSearchField } from '@/components/spot-search-field';
import { Button, Field } from '@/components/ui';
import { colors, layout, radii, spacing, type } from '@/constants/theme';
import {
  useNearbySpotsQuery,
  useSaveTripMutation,
  useUploadTripMediaMutation,
} from '@/hooks/use-trips';
import type { PlaceResult } from '@/services/geocoding';
import {
  MAX_TRIP_MEDIA,
  MAX_VIDEO_SECONDS,
  MediaPickError,
  pickMediaDraftsFromLibrary,
  pickPhotoDraft,
  recordVideoDraft,
  type MediaDraft,
} from '@/services/media';
import { getWeatherSuggestion, type WeatherSuggestion } from '@/services/weather';
import { useAuthStore } from '@/stores/auth-store';
import { usePreference } from '@/stores/preferences-store';
import type { Author, FishingMode, NearbySpot, Trip } from '@/types/models';

import { LocationPickerMap } from './LocationPickerMap';

const WEATHER_PRESETS = [
  { value: 'Sunny', icon: 'sunny-outline' },
  { value: 'Partly cloudy', icon: 'partly-sunny-outline' },
  { value: 'Cloudy', icon: 'cloudy-outline' },
  { value: 'Rainy', icon: 'rainy-outline' },
] as const;

function weatherIcon(summary: string): keyof typeof Ionicons.glyphMap {
  const normalized = summary.toLowerCase();
  if (normalized.includes('rain') || normalized.includes('drizzle')) return 'rainy-outline';
  if (normalized.includes('snow')) return 'snow-outline';
  if (normalized.includes('cloud') || normalized.includes('overcast') || normalized.includes('fog')) return 'cloudy-outline';
  if (normalized.includes('clear') || normalized.includes('sun')) return 'sunny-outline';
  return 'partly-sunny-outline';
}

function ModeChoice({ value, onChange }: { value: FishingMode; onChange: (mode: FishingMode) => void }) {
  return <View style={styles.choiceRow} accessibilityRole="radiogroup">
    {([{ value: 'shore', icon: 'walk', label: 'From shore' }, { value: 'boat', icon: 'boat', label: 'From boat' }] as const).map((item) => {
      const selected = item.value === value;
      return <Pressable key={item.value} accessibilityRole="radio" accessibilityState={{ selected }}
        onPress={() => onChange(item.value)} style={[styles.modeChoice, selected && styles.modeSelected]}>
        <Ionicons name={item.icon} size={23} color={selected ? colors.primaryDark : colors.muted} />
        <Text style={[styles.modeText, selected && styles.modeTextSelected]}>{item.label}</Text>
      </Pressable>;
    })}
  </View>;
}

function SectionTitle({ number, title, body }: { number: string; title: string; body?: string }) {
  return <View style={styles.sectionHead}>
    <View style={styles.sectionNumber}><Text style={styles.sectionNumberText}>{number}</Text></View>
    <View style={styles.sectionCopy}><Text style={styles.sectionTitle}>{title}</Text>{body ? <Text style={styles.sectionBody}>{body}</Text> : null}</View>
  </View>;
}

function DateRow({ label, value, onChange, mode, compact }: { label: string; value: Date; onChange: (date: Date) => void; mode: 'date' | 'time'; compact: boolean }) {
  const [visible, setVisible] = useState(false);
  const display = mode === 'date' ? value.toLocaleDateString() : value.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return <View style={[styles.dateWrap, compact && styles.fullWidth]}>
    <Text style={styles.smallLabel}>{label}</Text>
    <Pressable accessibilityRole="button" onPress={() => setVisible(true)} style={styles.dateButton}>
      <Ionicons name={mode === 'date' ? 'calendar-outline' : 'time-outline'} size={19} color={colors.primaryDark} />
      <Text style={styles.dateText}>{display}</Text>
    </Pressable>
    {visible ? <DateTimePicker value={value} mode={mode} maximumDate={new Date()} onChange={(_, date) => {
      setVisible(false);
      if (date) onChange(date);
    }} /> : null}
  </View>;
}

function StarRating({ value, onChange }: { value: number | null; onChange: (rating: number) => void }) {
  return <View style={styles.ratingWrap}>
    <View accessibilityRole="radiogroup" accessibilityLabel="Catch rating" style={styles.stars}>
      {[1, 2, 3, 4, 5].map((rating) => <Pressable
        key={rating}
        accessibilityRole="radio"
        accessibilityLabel={`${rating} star${rating === 1 ? '' : 's'}`}
        accessibilityState={{ selected: value === rating }}
        hitSlop={4}
        onPress={() => onChange(rating)}
        style={({ pressed }) => [styles.starButton, pressed && styles.pressed]}
      >
        <Ionicons name={value != null && rating <= value ? 'star' : 'star-outline'} size={34} color={colors.accent} />
      </Pressable>)}
    </View>
    <Text style={styles.ratingLabel}>{value ? `${value} out of 5` : 'Tap a star to rate the catch'}</Text>
  </View>;
}

function WeatherMetric({ icon, value, label }: { icon: keyof typeof Ionicons.glyphMap; value: string; label: string }) {
  return <View style={styles.weatherMetric}>
    <Ionicons name={icon} size={18} color={colors.primaryDark} />
    <Text style={styles.weatherMetricValue}>{value}</Text>
    <Text style={styles.weatherMetricLabel}>{label}</Text>
  </View>;
}

export function TripEntryForm({ trip }: { trip?: Trip }) {
  const user = useAuthStore((state) => state.user);
  const network = useNetInfo();
  const { fontScale, width } = useWindowDimensions();
  const compact = width < 380 || fontScale > 1.15;
  const connectionUnavailable = network.isConnected === false || network.isInternetReachable === false;
  const saveMutation = useSaveTripMutation();
  const uploadMutation = useUploadTripMediaMutation();
  const now = new Date();
  const [draftTripId] = useState(() => trip?.id ?? randomUUID());
  const [serverTrip, setServerTrip] = useState<Trip | undefined>(trip);
  const [spot, setSpot] = useState(trip?.spotName ?? '');
  // Editing keeps the trip's own answer; only a new trip falls back to the preference.
  const defaultFishingMode = usePreference('defaultFishingMode');
  const [fishingMode, setFishingMode] = useState<FishingMode>(trip?.fishingMode ?? defaultFishingMode);
  const [guests, setGuests] = useState(trip?.participants ?? '');
  const [companions, setCompanions] = useState<Author[]>(trip?.participantMembers ?? []);
  const [targetSpecies, setTargetSpecies] = useState(trip?.targetSpecies ?? '');
  const [equipment, setEquipment] = useState(trip?.equipment ?? '');
  const [baits, setBaits] = useState<string[]>(trip?.baits ?? []);
  const [waterTemperature, setWaterTemperature] = useState(trip?.waterTemperature == null ? '' : String(trip.waterTemperature));
  const [airTemperature, setAirTemperature] = useState(trip?.airTemperatureC == null ? '' : String(trip.airTemperatureC));
  const [windSpeed, setWindSpeed] = useState(trip?.windSpeedKph == null ? '' : String(trip.windSpeedKph));
  const [pressure, setPressure] = useState(trip?.airPressureHpa == null ? '' : String(trip.airPressureHpa));
  const [weatherSummary, setWeatherSummary] = useState(trip?.weatherSummary ?? '');
  const [weatherDescription, setWeatherDescription] = useState(trip?.weatherDescription ?? '');
  const [weatherSource, setWeatherSource] = useState<string | null>(trip?.weatherSource ?? null);
  const [weatherObservedAt, setWeatherObservedAt] = useState<string | null>(trip?.weatherObservedAt ?? null);
  const [notes, setNotes] = useState(trip?.notes ?? '');
  const [latitude, setLatitude] = useState<number | null>(trip?.latitude ?? null);
  const [longitude, setLongitude] = useState<number | null>(trip?.longitude ?? null);
  const [selectedSpot, setSelectedSpot] = useState<NearbySpot | null>(null);
  const [nearbyCoordinate, setNearbyCoordinate] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [startedAt, setStartedAt] = useState(trip ? new Date(trip.startedAt) : new Date(now.getTime() - 2 * 60 * 60 * 1000));
  const [endedAt, setEndedAt] = useState(trip ? new Date(trip.endedAt) : now);
  const [showMore, setShowMore] = useState(true);
  const [weather, setWeather] = useState<WeatherSuggestion | null>(null);
  const [weatherAccepted, setWeatherAccepted] = useState(false);
  const [weatherBusy, setWeatherBusy] = useState(false);
  const [setupPhoto, setSetupPhoto] = useState<MediaDraft | null>(null);
  const [tripMedia, setTripMedia] = useState<MediaDraft[]>([]);
  const [catchRating, setCatchRating] = useState<number | null>(trip?.catchRating ?? null);
  const [catchReview, setCatchReview] = useState(trip?.catchReview ?? '');
  const busy = saveMutation.isPending || uploadMutation.isPending;
  const selectedMediaCount = (setupPhoto ? 1 : 0) + tripMedia.length;
  const existingMediaCount = serverTrip?.photoCount ?? 0;
  const totalMediaCount = existingMediaCount + selectedMediaCount;
  const nearbyQuery = useNearbySpotsQuery(
    nearbyCoordinate?.latitude ?? null,
    nearbyCoordinate?.longitude ?? null,
    selectedSpot == null && latitude != null && longitude != null,
  );

  useEffect(() => {
    if (latitude == null || longitude == null || selectedSpot) return;
    const timer = setTimeout(() => setNearbyCoordinate({ latitude, longitude }), 350);
    return () => clearTimeout(timer);
  }, [latitude, longitude, selectedSpot]);

  const invalidateSuggestedWeather = () => {
    setWeather(null); setWeatherAccepted(false); setWeatherSource(null); setWeatherObservedAt(null);
  };

  const setCoordinates = ({ latitude: nextLat, longitude: nextLng }: { latitude: number; longitude: number }) => {
    if (selectedSpot
      && (selectedSpot.latitude !== nextLat || selectedSpot.longitude !== nextLng)) {
      setSelectedSpot(null);
    }
    setLatitude(nextLat); setLongitude(nextLng); invalidateSuggestedWeather();
  };

  const changeSpotName = (value: string) => {
    if (selectedSpot && value !== selectedSpot.name) setSelectedSpot(null);
    setSpot(value);
  };

  const reuseSpot = (choice: NearbySpot) => {
    setSelectedSpot(choice);
    setSpot(choice.name);
    setLatitude(choice.latitude);
    setLongitude(choice.longitude);
    invalidateSuggestedWeather();
  };

  // Choosing a searched place sets the name and the pin together, so a trip cannot end up
  // labelled "Turtle Lake" with a pin somewhere else.
  const selectSpot = (place: PlaceResult) => setCoordinates(place);

  const setManualWeather = (value: string) => {
    setWeatherSummary(value); setWeatherAccepted(false); setWeatherSource(null); setWeatherObservedAt(null);
  };

  const locate = async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) return Alert.alert('Location needed', 'Tap the map or enter coordinates manually instead.');
      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setCoordinates(location.coords);
    } catch { Alert.alert('Could not find you', 'Tap a place on the map or enter its coordinates.'); }
  };

  const suggestWeather = async () => {
    if (latitude == null || longitude == null) return Alert.alert('Choose a location first');
    setWeatherBusy(true);
    try {
      const suggestion = await getWeatherSuggestion(latitude, longitude, startedAt);
      setWeather(suggestion); setWeatherAccepted(false);
    } catch (error) {
      Alert.alert('Weather unavailable', error instanceof Error ? error.message : 'You can enter pressure manually.');
    } finally { setWeatherBusy(false); }
  };

  const acceptWeather = () => {
    if (weather) {
      setPressure(String(Math.round(weather.airPressureHpa)));
      setAirTemperature(String(Math.round(weather.temperatureC)));
      setWindSpeed(String(Math.round(weather.windSpeedKph)));
      setWeatherSummary(weather.weatherSummary);
      setWeatherSource(weather.source);
      setWeatherObservedAt(weather.observedAt);
      setWeatherAccepted(true);
    }
  };

  const addSetupPhoto = (source: 'camera' | 'library') => {
    void (async () => {
      try {
        if (!setupPhoto && totalMediaCount >= MAX_TRIP_MEDIA) {
          Alert.alert('Media limit reached', `A trip can hold up to ${MAX_TRIP_MEDIA} photos and videos.`);
          return;
        }
        const photo = await pickPhotoDraft(source);
        if (photo) setSetupPhoto(photo);
      } catch (error) {
        Alert.alert('Could not add photo', error instanceof Error ? error.message : 'Try again');
      }
    })();
  };

  const chooseSetupPhoto = () => Alert.alert(
    'Bait or setup photo',
    'Take a new photo or choose one from your library.',
    [
      { text: 'Take photo', onPress: () => addSetupPhoto('camera') },
      { text: 'Choose photo', onPress: () => addSetupPhoto('library') },
      { text: 'Cancel', style: 'cancel' },
    ],
  );

  const remainingMediaSlots = () => {
    const remaining = MAX_TRIP_MEDIA - totalMediaCount;
    if (remaining <= 0) {
      Alert.alert('Media limit reached', `A trip can hold up to ${MAX_TRIP_MEDIA} photos and videos.`);
      return 0;
    }
    return remaining;
  };

  const keepNewMedia = (selected: MediaDraft[]) => setTripMedia((current) => {
    const existingUris = new Set([setupPhoto?.originalUri, ...current.map((item) => item.originalUri)].filter(Boolean));
    return [...current, ...selected.filter((item) => !existingUris.has(item.originalUri))]
      .slice(0, MAX_TRIP_MEDIA - existingMediaCount - (setupPhoto ? 1 : 0));
  });

  const addTripMedia = async () => {
    try {
      const remaining = remainingMediaSlots();
      if (!remaining) return;
      const { drafts, rejected } = await pickMediaDraftsFromLibrary(remaining);
      keepNewMedia(drafts);
      // A clip the API would refuse is reported here rather than after a long upload, and
      // the rest of the selection is kept instead of being discarded with it.
      if (rejected.length) Alert.alert('Some items were not added', [...new Set(rejected)].join('\n\n'));
    } catch (error) {
      Alert.alert('Could not add media', error instanceof Error ? error.message : 'Try again');
    }
  };

  const recordTripVideo = async () => {
    try {
      if (!remainingMediaSlots()) return;
      const clip = await recordVideoDraft();
      if (clip) keepNewMedia([clip]);
    } catch (error) {
      const message = error instanceof MediaPickError || error instanceof Error ? error.message : 'Try again';
      Alert.alert('Could not add the video', message);
    }
  };

  const chooseTripMedia = () => Alert.alert(
    'Add media',
    `Choose photos and videos from your library, or record a clip of up to ${MAX_VIDEO_SECONDS} seconds.`,
    [
      { text: 'Choose from library', onPress: () => void addTripMedia() },
      { text: 'Record a video', onPress: () => void recordTripVideo() },
      { text: 'Cancel', style: 'cancel' },
    ],
  );

  const submit = async () => {
    if (!user) return;
    if (connectionUnavailable) {
      return Alert.alert('Connection required', 'Reconnect to save this trip to your account. Your entries and selected photos will stay in this form.');
    }
    if (!spot.trim() || !equipment.trim() || !baits.length || latitude == null || longitude == null) {
      return Alert.alert('A few details are missing', 'Add a spot, setup, at least one bait, and a location to save this trip.');
    }
    const pressureValue = pressure ? Number(pressure) : null;
    if (pressure && !Number.isFinite(pressureValue)) return Alert.alert('Check the pressure', 'Enter pressure in hPa, for example 1013.');
    const waterTemperatureValue = waterTemperature ? Number(waterTemperature) : null;
    if (waterTemperature && !Number.isFinite(waterTemperatureValue)) return Alert.alert('Check the water temperature', 'Enter a number in °C, for example 14.');
    const airTemperatureValue = airTemperature ? Number(airTemperature) : null;
    if (airTemperature && !Number.isFinite(airTemperatureValue)) return Alert.alert('Check the air temperature', 'Enter a number in °C, for example 18.');
    const windSpeedValue = windSpeed ? Number(windSpeed) : null;
    if (windSpeed && !Number.isFinite(windSpeedValue)) return Alert.alert('Check the wind speed', 'Enter a number in km/h, for example 12.');
    try {
      const common = {
        spotName: spot,
        spotId: selectedSpot?.id ?? null,
        spotVersion: selectedSpot?.version ?? null,
        fishingMode,
        participants: guests,
        participantIds: companions.map((member) => member.id),
        targetSpecies,
        equipment,
        baits,
        waterTemperature: waterTemperatureValue,
        airTemperatureC: airTemperatureValue,
        windSpeedKph: windSpeedValue,
        airPressureHpa: pressureValue,
        weatherSummary: weatherSummary.trim() || null,
        weatherDescription: weatherDescription.trim() || null,
        weatherSource,
        weatherObservedAt,
        notes, latitude, longitude,
        catchRating,
        catchReview: catchReview.trim() || null,
      };
      const input = { ...common, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString() };
      const savedTrip = await saveMutation.mutateAsync({ id: draftTripId, version: serverTrip?.version, input });
      setServerTrip(savedTrip);

      const drafts = [setupPhoto, ...tripMedia]
        .filter((item): item is MediaDraft => item != null)
        .filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index);
      if (drafts.length) {
        const result = await uploadMutation.mutateAsync({ tripId: savedTrip.id, drafts });
        const uploaded = new Set(result.uploadedIds);
        if (uploaded.size) {
          setServerTrip((current) => current ? {
            ...current,
            mediaCount: Math.min(MAX_TRIP_MEDIA, (current.photoCount ?? 0) + uploaded.size),
          } : current);
        }
        if (setupPhoto && uploaded.has(setupPhoto.id)) setSetupPhoto(null);
        setTripMedia((current) => current.filter((item) => !uploaded.has(item.id)));
        if (result.failures.length) {
          const transportFailures = result.failures.filter((failure) => failure.status === 0);
          const serverFailures = result.failures.filter((failure) => failure.status != null && failure.status >= 500);
          const permanentFailures = result.failures.filter((failure) => !failure.retryable);
          const guidance: string[] = [];
          if (permanentFailures.length) {
            const messages = [...new Set(permanentFailures.map((failure) => failure.message))].slice(0, 2).join(' ');
            guidance.push(`${permanentFailures.length} could not be accepted: ${messages} Remove the affected selection or refresh the trip and review its current photos.`);
          }
          if (transportFailures.length) {
            guidance.push(`${transportFailures.length} upload${transportFailures.length === 1 ? '' : 's'} lost the connection. Reconnect and tap Save again.`);
          }
          if (serverFailures.length) {
            guidance.push(`${serverFailures.length} upload${serverFailures.length === 1 ? '' : 's'} hit a temporary server problem. Tap Save again shortly.`);
          }
          Alert.alert(
            'Trip saved; some media needs attention',
            `${guidance.join('\n\n')} Anything that did not upload stays selected in this form.`,
          );
          return;
        }
      }
      if (trip) router.back();
      else router.replace(`/trip/${savedTrip.id}`);
    } catch (error) { Alert.alert('Could not save trip', error instanceof Error ? error.message : 'Try again'); }
  };

  if (!user) return null;
  return <View style={styles.form}>
    <SectionTitle number="1" title="When did you fish?" body="Choose the start and finish time for this trip." />
    <View style={[styles.dateGrid, compact && styles.stackGrid]}>
      <DateRow compact={compact} label="Start date" value={startedAt} onChange={(date) => { setStartedAt(new Date(date.getFullYear(), date.getMonth(), date.getDate(), startedAt.getHours(), startedAt.getMinutes())); invalidateSuggestedWeather(); }} mode="date" />
      <DateRow compact={compact} label="Start time" value={startedAt} onChange={(date) => { setStartedAt(new Date(startedAt.getFullYear(), startedAt.getMonth(), startedAt.getDate(), date.getHours(), date.getMinutes())); invalidateSuggestedWeather(); }} mode="time" />
      <DateRow compact={compact} label="End date" value={endedAt} onChange={(date) => setEndedAt(new Date(date.getFullYear(), date.getMonth(), date.getDate(), endedAt.getHours(), endedAt.getMinutes()))} mode="date" />
      <DateRow compact={compact} label="End time" value={endedAt} onChange={(date) => setEndedAt(new Date(endedAt.getFullYear(), endedAt.getMonth(), endedAt.getDate(), date.getHours(), date.getMinutes()))} mode="time" />
    </View>

    <SectionTitle number="2" title="Where did you fish?" body="Search the water by name, or tap the map to drop the pin exactly where you want it." />
    <SpotSearchField
      bias={latitude == null || longitude == null ? null : { latitude, longitude }}
      onChangeText={changeSpotName}
      onSelectPlace={selectSpot}
      value={spot}
    />
    <LocationPickerMap latitude={latitude} longitude={longitude} onLocationChange={setCoordinates} height={230} />
    {selectedSpot ? <View style={styles.selectedSpotBanner}>
      <Ionicons color={colors.primaryDark} name="checkmark-circle" size={20} />
      <View style={styles.selectedSpotCopy}>
        <Text style={styles.selectedSpotTitle}>Using shared spot</Text>
        <Text style={styles.selectedSpotBody}>{selectedSpot.name}</Text>
      </View>
      <Pressable
        accessibilityLabel="Create a distinct spot instead"
        accessibilityRole="button"
        onPress={() => setSelectedSpot(null)}
      >
        <Text style={styles.detachText}>Detach</Text>
      </Pressable>
    </View> : nearbyQuery.data?.length ? <View style={styles.nearbySpots}>
      <Text style={styles.nearbyTitle}>Nearby shared spots</Text>
      <Text style={styles.nearbyHint}>Choose one only if it is the same fishing access point.</Text>
      {nearbyQuery.data.map((choice) => <Pressable
        accessibilityHint="Reuses this shared fishing spot"
        accessibilityLabel={`${choice.name}, ${choice.distanceM} metres away`}
        accessibilityRole="button"
        key={choice.id}
        onPress={() => reuseSpot(choice)}
        style={({ pressed }) => [styles.nearbyChoice, pressed && styles.pressed]}
      >
        <View style={styles.nearbyIcon}>
          <Ionicons color={colors.primaryDark} name="location-outline" size={18} />
        </View>
        <View style={styles.nearbyCopy}>
          <Text numberOfLines={1} style={styles.nearbyName}>{choice.name}</Text>
          <Text style={styles.nearbyMeta}>
            {choice.distanceM} m away · {choice.tripCount} {choice.tripCount === 1 ? 'trip' : 'trips'}
          </Text>
        </View>
        <Text style={styles.reuseText}>Use</Text>
      </Pressable>)}
    </View> : null}
    <Button title="Use my current location" variant="secondary" onPress={() => void locate()} />
    <View style={[styles.coordinateRow, compact && styles.stackGrid]}>
      <Field label="Latitude" value={latitude == null ? '' : String(latitude)} onChangeText={(value) => { const n = Number(value); setSelectedSpot(null); setLatitude(value && Number.isFinite(n) ? n : null); invalidateSuggestedWeather(); }} keyboardType="decimal-pad" containerStyle={[styles.coordinateField, compact && styles.fullWidth]} />
      <Field label="Longitude" value={longitude == null ? '' : String(longitude)} onChangeText={(value) => { const n = Number(value); setSelectedSpot(null); setLongitude(value && Number.isFinite(n) ? n : null); invalidateSuggestedWeather(); }} keyboardType="decimal-pad" containerStyle={[styles.coordinateField, compact && styles.fullWidth]} />
    </View>

    <SectionTitle number="3" title="How did you fish?" />
    <ModeChoice value={fishingMode} onChange={setFishingMode} />
    <BaitPicker value={baits} onChange={setBaits} />
    <Field label="Rod and setup" value={equipment} onChangeText={setEquipment} placeholder="Rod, reel, line and rig…" />
    <Pressable accessibilityRole="button" accessibilityLabel="Add a bait or setup photo" onPress={chooseSetupPhoto} style={({ pressed }) => [styles.photoButton, pressed && styles.pressed]}>
      <View style={styles.photoButtonIcon}><Ionicons name="camera-outline" size={24} color={colors.primaryDark} /></View>
      <View style={styles.photoButtonCopy}><Text style={styles.photoButtonTitle}>{setupPhoto ? 'Change bait or setup photo' : 'Add bait or setup photo'}</Text><Text style={styles.photoButtonBody}>Take a clear photo of the bait, rod, or rig.</Text></View>
      <Ionicons name="chevron-forward" size={19} color={colors.muted} />
    </Pressable>
    {setupPhoto ? <View style={styles.setupPreview}>
      <Image source={{ uri: setupPhoto.uri }} style={styles.setupImage} />
      <Pressable accessibilityRole="button" accessibilityLabel="Remove bait or setup photo" onPress={() => setSetupPhoto(null)} style={styles.removePhoto}><Ionicons name="close" size={19} color={colors.white} /></Pressable>
    </View> : null}

    <SectionTitle number="4" title="Conditions" body="Describe what the day felt like, or use a historical suggestion from the trip's place and time." />
    <View style={styles.weatherSection}>
      <View style={styles.weatherFieldHead}>
        <View style={styles.weatherSymbols}><Ionicons name="sunny" size={27} color={colors.accent} /><Ionicons name="cloud" size={26} color={colors.primary} style={styles.cloudSymbol} /></View>
        <View style={styles.weatherFieldCopy}><Text style={styles.weatherFieldTitle}>Weather</Text><Text style={styles.weatherFieldBody}>Tap the closest match or describe it in your own words.</Text></View>
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Weather" style={styles.weatherPresets}>
        {WEATHER_PRESETS.map((preset) => <Pressable key={preset.value} accessibilityRole="radio" accessibilityState={{ selected: weatherSummary === preset.value }} onPress={() => setManualWeather(preset.value)} style={[styles.weatherPreset, compact && styles.weatherPresetCompact, weatherSummary === preset.value && styles.weatherPresetSelected]}>
          <Ionicons name={preset.icon} size={25} color={weatherSummary === preset.value ? colors.primaryDark : colors.muted} />
          <Text numberOfLines={2} style={[styles.weatherPresetText, weatherSummary === preset.value && styles.weatherPresetTextSelected]}>{preset.value}</Text>
        </Pressable>)}
      </View>
      <View style={styles.selectedWeather}>
        <Ionicons name={weatherSummary ? weatherIcon(weatherSummary) : 'help-circle-outline'} size={21} color={weatherSummary ? colors.primaryDark : colors.muted} />
        <View style={styles.selectedWeatherCopy}><Text style={styles.selectedWeatherLabel}>Selected weather</Text><Text style={[styles.selectedWeatherValue, !weatherSummary && styles.selectedWeatherEmpty]}>{weatherSummary || 'Not selected yet'}</Text></View>
      </View>
      {weatherSource ? <View style={styles.weatherProvenance}><Ionicons name="checkmark-circle" size={17} color={colors.primaryDark} /><Text style={styles.weatherProvenanceText}>Historical weather from {weatherSource}{weatherObservedAt ? ` · ${new Date(weatherObservedAt).toLocaleString()}` : ''}</Text></View> : null}
    </View>
    <Button title={weatherBusy ? 'Checking conditions…' : 'Suggest from weather'} variant="secondary" busy={weatherBusy} onPress={() => void suggestWeather()} />
    {weather ? <View style={styles.weatherCard}>
      <View style={styles.weatherSuggestionTop}>
        <View style={styles.weatherIcon}><Ionicons name={weatherIcon(weather.weatherSummary)} size={27} color={colors.primaryDark} /></View>
        <View style={styles.weatherCopy}><Text style={styles.weatherTitle}>{weather.weatherSummary}</Text><Text style={styles.source}>Historical suggestion · {new Date(weather.observedAt).toLocaleString()}</Text></View>
        <Pressable accessibilityRole="button" accessibilityState={{ selected: weatherAccepted }} onPress={acceptWeather} style={[styles.useButton, weatherAccepted && styles.usedButton]}><Text style={styles.useText}>{weatherAccepted ? 'Added' : 'Use details'}</Text></Pressable>
      </View>
      <View style={styles.weatherMetrics}>
        <WeatherMetric icon="thermometer-outline" value={`${Math.round(weather.temperatureC)}°`} label="Air" />
        <WeatherMetric icon="leaf-outline" value={`${Math.round(weather.windSpeedKph)}`} label="km/h wind" />
        <WeatherMetric icon="speedometer-outline" value={`${Math.round(weather.airPressureHpa)}`} label="hPa" />
      </View>
    </View> : null}
    <View style={[styles.conditionGrid, compact && styles.stackGrid]}>
      <Field containerStyle={[styles.conditionField, compact && styles.fullWidth]} label="Air temperature °C" value={airTemperature} onChangeText={setAirTemperature} keyboardType="decimal-pad" placeholder="e.g. 18" />
      <Field containerStyle={[styles.conditionField, compact && styles.fullWidth]} label="Wind speed km/h" value={windSpeed} onChangeText={setWindSpeed} keyboardType="decimal-pad" placeholder="e.g. 12" />
      <Field containerStyle={[styles.conditionField, compact && styles.fullWidth]} label="Pressure hPa" value={pressure} onChangeText={setPressure} keyboardType="decimal-pad" placeholder="e.g. 1013" />
      <Field containerStyle={[styles.conditionField, compact && styles.fullWidth]} label="Water temperature °C" value={waterTemperature} onChangeText={setWaterTemperature} keyboardType="decimal-pad" placeholder="Optional" />
    </View>
    <Field label="Weather description (optional)" value={weatherDescription} onChangeText={setWeatherDescription} maxLength={1000} placeholder="Anything unusual—sudden wind, fog, changing conditions…" multiline />

    <Pressable accessibilityRole="button" accessibilityState={{ expanded: showMore }} onPress={() => setShowMore((value) => !value)} style={styles.moreButton}>
      <Text style={styles.moreText}>{showMore ? 'Hide extra details' : 'Add targets, friends & notes'}</Text>
      <Ionicons name={showMore ? 'chevron-up' : 'chevron-down'} size={19} color={colors.primaryDark} />
    </Pressable>
    {showMore ? <View style={styles.moreFields}>
      <CompanionsPicker
        guests={guests}
        members={companions}
        onChangeGuests={setGuests}
        onChangeMembers={setCompanions}
        viewerId={user.id}
      />
      <Field label="Target species" value={targetSpecies} onChangeText={setTargetSpecies} placeholder="Trout, carp…" />
      <Field label="Trip notes" value={notes} onChangeText={setNotes} placeholder="Water clarity, technique, memorable moments…" multiline />
    </View> : null}

    <>
      <SectionTitle number="5" title="Review the catching" body="Rate how the catching went and leave a short description." />
      <StarRating value={catchRating} onChange={setCatchRating} />
      <Field label="Description" value={catchReview} onChangeText={setCatchReview} maxLength={2000} placeholder="What made the catching good, difficult, or memorable?" multiline />

      <View style={styles.tripMediaHead}>
        <View style={styles.tripMediaCopy}>
          <Text style={styles.tripMediaTitle}>Trip media</Text>
          <Text style={styles.tripMediaBody}>Keep up to {MAX_TRIP_MEDIA} photos and videos with this trip. Videos can run up to {MAX_VIDEO_SECONDS} seconds.</Text>
        </View>
        {totalMediaCount ? <Text style={styles.mediaCount}>{totalMediaCount}/{MAX_TRIP_MEDIA}</Text> : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Add photos or videos" onPress={chooseTripMedia} style={({ pressed }) => [styles.addImagesButton, pressed && styles.pressed]}>
        <Ionicons name="images-outline" size={24} color={colors.primaryDark} /><Text style={styles.addImagesText}>Add media</Text>
      </Pressable>
      {tripMedia.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoStrip}>
        {tripMedia.map((item, index) => <View key={item.id} style={styles.galleryPreview}>
          {item.kind === 'video'
            ? <View style={styles.videoPreview}>
              <Ionicons name="videocam" size={26} color={colors.onDarkSoft} />
              <Text style={styles.videoPreviewText}>{item.durationMs ? `${Math.round(item.durationMs / 1000)}s` : 'Video'}</Text>
            </View>
            : <Image accessibilityLabel={`Selected trip photo ${index + 1} of ${tripMedia.length}`} source={{ uri: item.uri }} style={styles.galleryImage} />}
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove selected ${item.kind === 'video' ? 'video' : 'photo'} ${index + 1}`} onPress={() => setTripMedia((current) => current.filter((_, itemIndex) => itemIndex !== index))} style={styles.removePhoto}><Ionicons name="close" size={19} color={colors.white} /></Pressable>
        </View>)}
      </ScrollView> : null}
    </>

    <Button title={trip ? 'Save changes' : 'Save fishing trip'} busy={busy} disabled={connectionUnavailable} onPress={() => void submit()} />
    {connectionUnavailable ? <Text accessibilityRole="alert" style={styles.connectionNote}><Ionicons name="cloud-offline-outline" size={14} /> Reconnect to save this trip to your account. This form stays open.</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  sectionHead: {
    flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start',
    marginTop: spacing.xl, marginBottom: spacing.md,
  },
  sectionNumber: {
    width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.primaryFaint, marginTop: 2,
  },
  sectionNumberText: { ...type.caption, fontWeight: '800', color: colors.primaryDark },
  sectionCopy: { flex: 1, gap: 2 },
  sectionTitle: { ...type.heading, color: colors.ink },
  sectionBody: { ...type.callout, color: colors.muted },
  choiceRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  modeChoice: {
    flex: 1, minHeight: 56, borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surface, paddingHorizontal: spacing.md,
    flexDirection: 'row', gap: spacing.sm, alignItems: 'center', justifyContent: 'center',
  },
  modeSelected: { borderColor: colors.primary, backgroundColor: colors.primaryFaint },
  modeText: { ...type.callout, fontWeight: '700', color: colors.muted },
  modeTextSelected: { color: colors.primaryDark },
  coordinateRow: { flexDirection: 'row', gap: spacing.sm },
  coordinateField: { flex: 1 },
  selectedSpotBanner: {
    minHeight: 58, padding: spacing.md, borderRadius: radii.md,
    backgroundColor: colors.primaryFaint, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  selectedSpotCopy: { flex: 1, gap: 1 },
  selectedSpotTitle: { ...type.overline, color: colors.primaryDark },
  selectedSpotBody: { ...type.callout, color: colors.ink },
  detachText: { ...type.callout, fontWeight: '700', color: colors.primaryDark },
  nearbySpots: {
    padding: spacing.md, borderRadius: radii.md, borderWidth: 1,
    borderColor: colors.borderSoft, backgroundColor: colors.surface, gap: spacing.xs,
  },
  nearbyTitle: { ...type.subhead, color: colors.ink },
  nearbyHint: { ...type.caption, color: colors.muted, marginBottom: spacing.xs },
  nearbyChoice: {
    minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSoft,
  },
  nearbyIcon: {
    width: 34, height: 34, borderRadius: radii.sm, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center',
  },
  nearbyCopy: { flex: 1, gap: 1 },
  nearbyName: { ...type.bodyStrong, color: colors.ink },
  nearbyMeta: { ...type.caption, color: colors.muted },
  reuseText: { ...type.callout, fontWeight: '800', color: colors.primaryDark },
  weatherSection: { marginBottom: spacing.xs },
  weatherFieldHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.md },
  weatherSymbols: { width: 50, height: 44, position: 'relative', justifyContent: 'flex-start' },
  cloudSymbol: { position: 'absolute', right: 1, bottom: 0 },
  weatherFieldCopy: { flex: 1, gap: 2 },
  weatherFieldTitle: { ...type.subhead, color: colors.ink },
  weatherFieldBody: { ...type.caption, color: colors.muted },
  weatherPresets: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  weatherPreset: {
    flexGrow: 1, flexBasis: '21%', minHeight: 74, paddingHorizontal: 4, paddingVertical: spacing.sm,
    borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.borderSoft, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center', gap: 5,
  },
  weatherPresetCompact: { flexBasis: '46%' },
  weatherPresetSelected: { borderColor: colors.primary, backgroundColor: colors.primaryFaint },
  weatherPresetText: { ...type.caption, fontSize: 11, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  weatherPresetTextSelected: { color: colors.primaryDark },
  selectedWeather: {
    minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md, borderRadius: radii.md, backgroundColor: colors.surfaceSunken,
    marginBottom: spacing.sm,
  },
  selectedWeatherCopy: { flex: 1, gap: 2 },
  selectedWeatherLabel: { ...type.overline, color: colors.muted },
  selectedWeatherValue: { ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  selectedWeatherEmpty: { color: colors.faint, fontWeight: '500' },
  weatherProvenance: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md,
    borderRadius: radii.md, backgroundColor: colors.primaryFaint,
  },
  weatherProvenanceText: { flex: 1, ...type.caption, fontWeight: '600', color: colors.primaryDark },
  weatherCard: { borderRadius: radii.lg, backgroundColor: colors.primaryFaint, padding: spacing.lg, gap: spacing.md },
  weatherSuggestionTop: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  weatherIcon: {
    width: 46, height: 46, borderRadius: radii.md, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center',
  },
  weatherCopy: { flex: 1, gap: 2 },
  weatherTitle: { ...type.subhead, color: colors.ink },
  source: { ...type.caption, fontSize: 11, color: colors.muted },
  weatherMetrics: { flexDirection: 'row', gap: spacing.sm },
  weatherMetric: {
    flex: 1, minHeight: 70, borderRadius: radii.md, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center', padding: spacing.xs, gap: 2,
  },
  weatherMetricValue: { ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  weatherMetricLabel: { ...type.caption, fontSize: 10, color: colors.muted, textAlign: 'center' },
  useButton: {
    minWidth: 88, minHeight: layout.touch, paddingHorizontal: spacing.md, borderRadius: radii.pill,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
  },
  useText: { ...type.callout, fontWeight: '800', color: colors.navyDeep },
  usedButton: { backgroundColor: colors.primarySoft },
  conditionGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  conditionField: { width: '48%' },
  moreButton: {
    minHeight: 52, borderRadius: radii.md, backgroundColor: colors.surfaceSunken, paddingHorizontal: spacing.lg,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  moreText: { ...type.callout, fontWeight: '700', color: colors.primaryDark },
  moreFields: { paddingTop: spacing.md },
  connectionNote: {
    ...type.caption, color: colors.muted, textAlign: 'center', marginBottom: spacing.lg, marginTop: spacing.sm,
  },
  dateGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  dateWrap: { width: '48%', flexGrow: 1, gap: spacing.xs },
  smallLabel: { ...type.caption, fontWeight: '700', color: colors.inkSoft },
  dateButton: {
    minHeight: 50, borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surface, paddingHorizontal: spacing.md,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  dateText: { ...type.bodyStrong, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  photoButton: {
    minHeight: 68, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.borderSoft,
    backgroundColor: colors.surface, padding: spacing.md, flexDirection: 'row', gap: spacing.md,
    alignItems: 'center', marginBottom: spacing.sm,
  },
  photoButtonIcon: {
    width: 44, height: 44, borderRadius: radii.sm, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center',
  },
  photoButtonCopy: { flex: 1, gap: 2 },
  photoButtonTitle: { ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  photoButtonBody: { ...type.caption, color: colors.muted },
  setupPreview: {
    height: 190, borderRadius: radii.lg, overflow: 'hidden', marginBottom: spacing.md,
    backgroundColor: colors.surfaceSunken,
  },
  setupImage: { width: '100%', height: '100%' },
  removePhoto: {
    position: 'absolute', right: spacing.sm, top: spacing.sm, width: 34, height: 34, borderRadius: 17,
    backgroundColor: 'rgba(5, 36, 48, 0.78)', alignItems: 'center', justifyContent: 'center',
  },
  ratingWrap: {
    alignItems: 'center', borderRadius: radii.lg, backgroundColor: colors.accentSoft,
    paddingVertical: spacing.lg, marginBottom: spacing.md, gap: 2,
  },
  stars: { flexDirection: 'row', justifyContent: 'center' },
  starButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  ratingLabel: { ...type.caption, fontWeight: '600', color: colors.warning },
  pressed: { opacity: 0.75 },
  tripMediaHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm },
  tripMediaCopy: { flex: 1, gap: 2 },
  tripMediaTitle: { ...type.subhead, color: colors.ink },
  tripMediaBody: { ...type.caption, color: colors.muted },
  mediaCount: {
    minWidth: 44, height: 28, paddingHorizontal: spacing.sm, borderRadius: 14, ...type.caption,
    fontWeight: '800', color: colors.primaryDark, backgroundColor: colors.primaryFaint,
    textAlign: 'center', lineHeight: 28,
  },
  addImagesButton: {
    minHeight: 56, borderRadius: radii.md, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primary,
    backgroundColor: colors.primaryFaint, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.sm,
  },
  addImagesText: { ...type.subhead, color: colors.primaryDark },
  photoStrip: {
    gap: spacing.sm, paddingVertical: spacing.xs, paddingRight: spacing.xl, marginBottom: spacing.md,
  },
  galleryPreview: {
    width: 128, height: 128, borderRadius: radii.md, overflow: 'hidden', backgroundColor: colors.surfaceSunken,
  },
  galleryImage: { width: '100%', height: '100%' },
  videoPreview: {
    width: '100%', height: '100%', backgroundColor: colors.navyDeep,
    alignItems: 'center', justifyContent: 'center', gap: 4,
  },
  videoPreviewText: { ...type.caption, fontWeight: '700', color: colors.onDarkSoft },
  stackGrid: { flexDirection: 'column' },
  fullWidth: { width: '100%' },
});

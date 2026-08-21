import { Ionicons } from '@expo/vector-icons';
import { useNetInfo } from '@react-native-community/netinfo';
import DateTimePicker from '@react-native-community/datetimepicker';
import { randomUUID } from 'expo-crypto';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { BaitPicker } from '@/components/bait-picker';
import { Field, PrimaryButton } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { useSaveTripMutation, useUploadTripPhotosMutation } from '@/hooks/use-trips';
import { MAX_TRIP_PHOTOS, pickPhotoDraft, pickPhotoDraftsFromLibrary, type PhotoDraft } from '@/services/media';
import { getWeatherSuggestion, type WeatherSuggestion } from '@/services/weather';
import { useAuthStore } from '@/stores/auth-store';
import type { FishingMode, Trip } from '@/types/models';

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
  const uploadMutation = useUploadTripPhotosMutation();
  const now = new Date();
  const [draftTripId] = useState(() => trip?.id ?? randomUUID());
  const [serverTrip, setServerTrip] = useState<Trip | undefined>(trip);
  const [spot, setSpot] = useState(trip?.spotName ?? '');
  const [fishingMode, setFishingMode] = useState<FishingMode>(trip?.fishingMode ?? 'shore');
  const [participants, setParticipants] = useState(trip?.participants ?? '');
  const [targetSpecies, setTargetSpecies] = useState(trip?.targetSpecies ?? '');
  const [equipment, setEquipment] = useState(trip?.equipment ?? '');
  const [bait, setBait] = useState(trip?.initialBait ?? '');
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
  const [startedAt, setStartedAt] = useState(trip ? new Date(trip.startedAt) : new Date(now.getTime() - 2 * 60 * 60 * 1000));
  const [endedAt, setEndedAt] = useState(trip ? new Date(trip.endedAt) : now);
  const [showMore, setShowMore] = useState(true);
  const [weather, setWeather] = useState<WeatherSuggestion | null>(null);
  const [weatherAccepted, setWeatherAccepted] = useState(false);
  const [weatherBusy, setWeatherBusy] = useState(false);
  const [setupPhoto, setSetupPhoto] = useState<PhotoDraft | null>(null);
  const [tripPhotos, setTripPhotos] = useState<PhotoDraft[]>([]);
  const [catchRating, setCatchRating] = useState<number | null>(trip?.catchRating ?? null);
  const [catchReview, setCatchReview] = useState(trip?.catchReview ?? '');
  const busy = saveMutation.isPending || uploadMutation.isPending;
  const selectedPhotoCount = (setupPhoto ? 1 : 0) + tripPhotos.length;
  const existingPhotoCount = serverTrip?.photoCount ?? 0;
  const totalPhotoCount = existingPhotoCount + selectedPhotoCount;

  const invalidateSuggestedWeather = () => {
    setWeather(null); setWeatherAccepted(false); setWeatherSource(null); setWeatherObservedAt(null);
  };

  const setCoordinates = ({ latitude: nextLat, longitude: nextLng }: { latitude: number; longitude: number }) => {
    setLatitude(nextLat); setLongitude(nextLng); invalidateSuggestedWeather();
  };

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
        if (!setupPhoto && totalPhotoCount >= MAX_TRIP_PHOTOS) {
          Alert.alert('Photo limit reached', `A trip can have up to ${MAX_TRIP_PHOTOS} photos.`);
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

  const addTripPhotos = async () => {
    try {
      const remaining = MAX_TRIP_PHOTOS - totalPhotoCount;
      if (remaining <= 0) {
        Alert.alert('Photo limit reached', `A trip can have up to ${MAX_TRIP_PHOTOS} photos.`);
        return;
      }
      const selected = await pickPhotoDraftsFromLibrary(remaining);
      setTripPhotos((current) => {
        const existingUris = new Set([setupPhoto?.originalUri, ...current.map((item) => item.originalUri)].filter(Boolean));
        return [...current, ...selected.filter((photo) => !existingUris.has(photo.originalUri))]
          .slice(0, MAX_TRIP_PHOTOS - existingPhotoCount - (setupPhoto ? 1 : 0));
      });
    } catch (error) {
      Alert.alert('Could not add images', error instanceof Error ? error.message : 'Try again');
    }
  };

  const submit = async () => {
    if (!user) return;
    if (connectionUnavailable) {
      return Alert.alert('Connection required', 'Reconnect to save this trip to your account. Your entries and selected photos will stay in this form.');
    }
    if (!spot.trim() || !equipment.trim() || !bait.trim() || latitude == null || longitude == null) {
      return Alert.alert('A few details are missing', 'Add a spot, setup, bait, and location to save this trip.');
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
        spotName: spot, fishingMode, participants, targetSpecies, equipment, bait,
        currentBait: trip && bait === trip.initialBait ? trip.currentBait : bait,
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

      const drafts = [setupPhoto, ...tripPhotos]
        .filter((photo): photo is PhotoDraft => photo != null)
        .filter((photo, index, all) => all.findIndex((item) => item.id === photo.id) === index);
      if (drafts.length) {
        const result = await uploadMutation.mutateAsync({ tripId: savedTrip.id, drafts });
        const uploaded = new Set(result.uploadedIds);
        if (uploaded.size) {
          setServerTrip((current) => current ? {
            ...current,
            photoCount: Math.min(MAX_TRIP_PHOTOS, (current.photoCount ?? 0) + uploaded.size),
          } : current);
        }
        if (setupPhoto && uploaded.has(setupPhoto.id)) setSetupPhoto(null);
        setTripPhotos((current) => current.filter((photo) => !uploaded.has(photo.id)));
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
            'Trip saved; some photos need attention',
            `${guidance.join('\n\n')} Unuploaded photos remain selected in this form.`,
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

    <SectionTitle number="2" title="Where did you fish?" body="Use GPS or tap the map to drop the pin exactly where you want it." />
    <Field label="Fishing spot" value={spot} onChangeText={setSpot} placeholder="Lake, river, or secret spot" />
    <LocationPickerMap latitude={latitude} longitude={longitude} onLocationChange={setCoordinates} height={230} />
    <PrimaryButton title="Use my current location" variant="secondary" onPress={() => void locate()} />
    <View style={[styles.coordinateRow, compact && styles.stackGrid]}>
      <Field label="Latitude" value={latitude == null ? '' : String(latitude)} onChangeText={(value) => { const n = Number(value); setLatitude(value && Number.isFinite(n) ? n : null); invalidateSuggestedWeather(); }} keyboardType="decimal-pad" containerStyle={[styles.coordinateField, compact && styles.fullWidth]} />
      <Field label="Longitude" value={longitude == null ? '' : String(longitude)} onChangeText={(value) => { const n = Number(value); setLongitude(value && Number.isFinite(n) ? n : null); invalidateSuggestedWeather(); }} keyboardType="decimal-pad" containerStyle={[styles.coordinateField, compact && styles.fullWidth]} />
    </View>

    <SectionTitle number="3" title="How did you fish?" />
    <ModeChoice value={fishingMode} onChange={setFishingMode} />
    <BaitPicker value={bait} onChange={setBait} />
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
    <PrimaryButton title={weatherBusy ? 'Checking conditions…' : 'Suggest from weather'} variant="secondary" busy={weatherBusy} onPress={() => void suggestWeather()} />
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
      <Field label="Fishing with" value={participants} onChangeText={setParticipants} placeholder="Names, separated by commas" />
      <Field label="Target species" value={targetSpecies} onChangeText={setTargetSpecies} placeholder="Trout, carp…" />
      <Field label="Trip notes" value={notes} onChangeText={setNotes} placeholder="Water clarity, technique, memorable moments…" multiline />
    </View> : null}

    <>
      <SectionTitle number="5" title="Review the catching" body="Rate how the catching went and leave a short description." />
      <StarRating value={catchRating} onChange={setCatchRating} />
      <Field label="Description" value={catchReview} onChangeText={setCatchReview} maxLength={2000} placeholder="What made the catching good, difficult, or memorable?" multiline />

      <View style={styles.tripPhotosHead}><View style={styles.tripPhotosCopy}><Text style={styles.tripPhotosTitle}>Trip images</Text><Text style={styles.tripPhotosBody}>Choose up to {MAX_TRIP_PHOTOS} photos to keep with this trip.</Text></View>{totalPhotoCount ? <Text style={styles.photoCount}>{totalPhotoCount}/{MAX_TRIP_PHOTOS}</Text> : null}</View>
      <Pressable accessibilityRole="button" accessibilityLabel="Add images from photo library" onPress={() => void addTripPhotos()} style={({ pressed }) => [styles.addImagesButton, pressed && styles.pressed]}>
        <Ionicons name="images-outline" size={24} color={colors.primaryDark} /><Text style={styles.addImagesText}>Add images</Text>
      </Pressable>
      {tripPhotos.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoStrip}>
        {tripPhotos.map((photo, index) => <View key={`${photo.uri}-${index}`} style={styles.galleryPreview}>
          <Image accessibilityLabel={`Selected trip image ${index + 1} of ${tripPhotos.length}`} source={{ uri: photo.uri }} style={styles.galleryImage} />
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove selected image ${index + 1}`} onPress={() => setTripPhotos((current) => current.filter((_, itemIndex) => itemIndex !== index))} style={styles.removePhoto}><Ionicons name="close" size={19} color={colors.white} /></Pressable>
        </View>)}
      </ScrollView> : null}
    </>

    <PrimaryButton title={trip ? 'Save changes' : 'Save fishing trip'} busy={busy} disabled={connectionUnavailable} onPress={() => void submit()} />
    {connectionUnavailable ? <Text accessibilityRole="alert" style={styles.connectionNote}><Ionicons name="cloud-offline-outline" size={14} /> Reconnect to save this trip to your account. This form stays open.</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  form: { gap: spacing.sm },
  sectionHead: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', marginTop: spacing.md, marginBottom: spacing.sm },
  sectionNumber: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.navy },
  sectionNumberText: { color: colors.white, fontSize: 13, fontWeight: '900' },
  sectionCopy: { flex: 1 }, sectionTitle: { color: colors.ink, fontSize: 20, fontWeight: '900', letterSpacing: -0.3 },
  sectionBody: { color: colors.muted, fontSize: 14, lineHeight: 20, marginTop: 3 },
  choiceRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  modeChoice: { flex: 1, minHeight: 58, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface, paddingHorizontal: spacing.md, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  modeSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  modeText: { color: colors.muted, fontWeight: '800' }, modeTextSelected: { color: colors.primaryDark },
  coordinateRow: { flexDirection: 'row', gap: spacing.sm }, coordinateField: { flex: 1 },
  weatherSection: { marginBottom: spacing.xs },
  weatherFieldHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  weatherSymbols: { width: 54, height: 46, position: 'relative', justifyContent: 'flex-start' },
  cloudSymbol: { position: 'absolute', right: 1, bottom: 0 },
  weatherFieldCopy: { flex: 1 }, weatherFieldTitle: { color: colors.ink, fontSize: 18, fontWeight: '900' },
  weatherFieldBody: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 2 },
  weatherPresets: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: spacing.md },
  weatherPreset: { flexGrow: 1, flexBasis: '21%', minHeight: 74, paddingHorizontal: 4, paddingVertical: 8, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', gap: 4 },
  weatherPresetCompact: { flexBasis: '46%' },
  weatherPresetSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  weatherPresetText: { color: colors.inkSoft, fontSize: 11, lineHeight: 13, fontWeight: '700', textAlign: 'center' }, weatherPresetTextSelected: { color: colors.primaryDark },
  selectedWeather: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border, marginBottom: spacing.sm },
  selectedWeatherCopy: { flex: 1 }, selectedWeatherLabel: { color: colors.muted, fontSize: 10, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.7 },
  selectedWeatherValue: { color: colors.ink, fontSize: 14, fontWeight: '800', marginTop: 2 }, selectedWeatherEmpty: { color: colors.muted, fontWeight: '600' },
  weatherProvenance: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, padding: spacing.sm, borderRadius: radii.sm, backgroundColor: colors.primarySoft },
  weatherProvenanceText: { flex: 1, color: colors.primaryDark, fontSize: 11, lineHeight: 16, fontWeight: '700' },
  weatherCard: { borderRadius: radii.lg, backgroundColor: colors.primarySoft, padding: spacing.md, gap: spacing.md },
  weatherSuggestionTop: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  weatherIcon: { width: 46, height: 46, borderRadius: 16, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  weatherCopy: { flex: 1 }, weatherTitle: { color: colors.ink, fontSize: 16, fontWeight: '900' },
  source: { color: colors.muted, fontSize: 10, lineHeight: 14, marginTop: 3 },
  weatherMetrics: { flexDirection: 'row', gap: 7 }, weatherMetric: { flex: 1, minHeight: 70, borderRadius: radii.sm, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', padding: 5 },
  weatherMetricValue: { color: colors.ink, fontSize: 15, fontWeight: '900', marginTop: 2 }, weatherMetricLabel: { color: colors.muted, fontSize: 9, marginTop: 1, textAlign: 'center' },
  useButton: { minWidth: 82, minHeight: 44, paddingHorizontal: 11, borderRadius: radii.pill, backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center' }, useText: { color: colors.navyDeep, fontWeight: '900' },
  usedButton: { backgroundColor: '#BDEBE4' },
  conditionGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }, conditionField: { width: '48%' },
  moreButton: { minHeight: 52, borderRadius: radii.md, backgroundColor: colors.sand, paddingHorizontal: spacing.md,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, moreText: { color: colors.primaryDark, fontWeight: '800' },
  moreFields: { paddingTop: spacing.sm }, connectionNote: { color: colors.muted, textAlign: 'center', fontSize: 12, lineHeight: 18, marginBottom: spacing.lg },
  dateGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  dateWrap: { width: '48%', flexGrow: 1, gap: spacing.xs }, smallLabel: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  dateButton: { minHeight: 52, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }, dateText: { color: colors.ink, fontWeight: '700', flexShrink: 1 },
  photoButton: { minHeight: 68, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    padding: spacing.sm, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', marginBottom: spacing.sm },
  photoButtonIcon: { width: 46, height: 46, borderRadius: 15, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  photoButtonCopy: { flex: 1 }, photoButtonTitle: { color: colors.ink, fontWeight: '900' }, photoButtonBody: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 2 },
  setupPreview: { height: 190, borderRadius: radii.lg, overflow: 'hidden', marginBottom: spacing.md, backgroundColor: colors.water }, setupImage: { width: '100%', height: '100%' },
  removePhoto: { position: 'absolute', right: 7, top: 7, width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(5,43,64,0.88)', alignItems: 'center', justifyContent: 'center' },
  ratingWrap: { alignItems: 'center', borderRadius: radii.md, backgroundColor: colors.sand, paddingVertical: spacing.md, marginBottom: spacing.md },
  stars: { flexDirection: 'row', justifyContent: 'center' }, starButton: { width: 49, height: 49, alignItems: 'center', justifyContent: 'center' }, ratingLabel: { color: colors.muted, fontSize: 12, fontWeight: '700', marginTop: 2 },
  pressed: { opacity: 0.75 }, tripPhotosHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm }, tripPhotosCopy: { flex: 1 },
  tripPhotosTitle: { color: colors.ink, fontSize: 18, fontWeight: '900' }, tripPhotosBody: { color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 2 },
  photoCount: { minWidth: 42, height: 30, paddingHorizontal: 6, borderRadius: 15, color: colors.white, backgroundColor: colors.primary, textAlign: 'center', textAlignVertical: 'center', fontWeight: '900' },
  addImagesButton: { minHeight: 56, borderRadius: radii.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.primary, backgroundColor: colors.primarySoft,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.sm }, addImagesText: { color: colors.primaryDark, fontSize: 16, fontWeight: '900' },
  photoStrip: { gap: spacing.sm, paddingVertical: spacing.xs, paddingRight: spacing.lg, marginBottom: spacing.md }, galleryPreview: { width: 132, height: 132, borderRadius: radii.md, overflow: 'hidden', backgroundColor: colors.water }, galleryImage: { width: '100%', height: '100%' },
  stackGrid: { flexDirection: 'column' },
  fullWidth: { width: '100%' },
});

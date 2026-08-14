import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BaitPicker } from '@/components/bait-picker';
import { Field, PrimaryButton } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { createFinishedTrip, createTrip, savePhoto } from '@/data/database';
import { persistPhotoDraft, pickPhotoDraft, pickPhotoDraftsFromLibrary, type PhotoDraft } from '@/services/media';
import { getWeatherSuggestion, type WeatherSuggestion } from '@/services/weather';
import { useAuthStore } from '@/stores/auth-store';
import type { FishingMode } from '@/types/models';

import { LocationPickerMap } from './LocationPickerMap';

type EntryMode = 'live' | 'finished';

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

function DateRow({ label, value, onChange, mode }: { label: string; value: Date; onChange: (date: Date) => void; mode: 'date' | 'time' }) {
  const [visible, setVisible] = useState(false);
  const display = mode === 'date' ? value.toLocaleDateString() : value.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return <View style={styles.dateWrap}>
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

export function TripEntryForm({ entryMode }: { entryMode: EntryMode }) {
  const user = useAuthStore((state) => state.user);
  const now = new Date();
  const [spot, setSpot] = useState('');
  const [fishingMode, setFishingMode] = useState<FishingMode>('shore');
  const [participants, setParticipants] = useState('');
  const [targetSpecies, setTargetSpecies] = useState('');
  const [equipment, setEquipment] = useState('');
  const [bait, setBait] = useState('');
  const [waterTemperature, setWaterTemperature] = useState('');
  const [pressure, setPressure] = useState('');
  const [notes, setNotes] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState(new Date(now.getTime() - 2 * 60 * 60 * 1000));
  const [endedAt, setEndedAt] = useState(now);
  const [showMore, setShowMore] = useState(entryMode === 'finished');
  const [weather, setWeather] = useState<WeatherSuggestion | null>(null);
  const [weatherAccepted, setWeatherAccepted] = useState(false);
  const [weatherBusy, setWeatherBusy] = useState(false);
  const [setupPhoto, setSetupPhoto] = useState<PhotoDraft | null>(null);
  const [tripPhotos, setTripPhotos] = useState<PhotoDraft[]>([]);
  const [catchRating, setCatchRating] = useState<number | null>(null);
  const [catchReview, setCatchReview] = useState('');
  const [busy, setBusy] = useState(false);

  const setCoordinates = ({ latitude: nextLat, longitude: nextLng }: { latitude: number; longitude: number }) => {
    setLatitude(nextLat); setLongitude(nextLng); setWeather(null); setWeatherAccepted(false);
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
      const suggestion = await getWeatherSuggestion(latitude, longitude, entryMode === 'finished' ? startedAt : undefined);
      setWeather(suggestion); setWeatherAccepted(false);
    } catch (error) {
      Alert.alert('Weather unavailable', error instanceof Error ? error.message : 'You can enter pressure manually.');
    } finally { setWeatherBusy(false); }
  };

  const acceptWeather = () => {
    if (weather) { setPressure(String(Math.round(weather.airPressureHpa))); setWeatherAccepted(true); }
  };

  const addSetupPhoto = (source: 'camera' | 'library') => {
    void (async () => {
      try {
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
      const selected = await pickPhotoDraftsFromLibrary();
      setTripPhotos((current) => [...current, ...selected.filter((photo) => !current.some((item) => item.uri === photo.uri))]);
    } catch (error) {
      Alert.alert('Could not add images', error instanceof Error ? error.message : 'Try again');
    }
  };

  const persistSelectedPhotos = async (tripId: string) => {
    const drafts = [setupPhoto, ...tripPhotos].filter((photo): photo is PhotoDraft => photo != null)
      .filter((photo, index, all) => all.findIndex((item) => item.uri === photo.uri) === index);
    let failed = 0;
    for (const draft of drafts) {
      try {
        const photo = await persistPhotoDraft(draft, tripId);
        await savePhoto(user!.id, photo);
      } catch { failed += 1; }
    }
    return failed;
  };

  const submit = async () => {
    if (!user) return;
    if (!spot.trim() || !equipment.trim() || !bait.trim() || latitude == null || longitude == null) {
      return Alert.alert('A few details are missing', 'Add a spot, setup, bait, and location to save this trip.');
    }
    const pressureValue = pressure ? Number(pressure) : null;
    if (pressure && !Number.isFinite(pressureValue)) return Alert.alert('Check the pressure', 'Enter pressure in hPa, for example 1013.');
    const waterTemperatureValue = waterTemperature ? Number(waterTemperature) : null;
    if (waterTemperature && !Number.isFinite(waterTemperatureValue)) return Alert.alert('Check the water temperature', 'Enter a number in °C, for example 14.');
    setBusy(true);
    try {
      const common = {
        spotName: spot, fishingMode, participants, targetSpecies, equipment, bait,
        waterTemperature: waterTemperatureValue,
        airPressureHpa: pressureValue,
        weatherSummary: weatherAccepted ? weather?.weatherSummary ?? null : null,
        weatherSource: weatherAccepted ? weather?.source ?? null : null,
        weatherObservedAt: weatherAccepted ? weather?.observedAt ?? null : null,
        notes, latitude, longitude,
        catchRating: entryMode === 'finished' ? catchRating : null,
        catchReview: entryMode === 'finished' ? catchReview.trim() || null : null,
      };
      let trip;
      if (entryMode === 'finished') {
        trip = await createFinishedTrip(user.id, { ...common, startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString() });
      } else {
        trip = await createTrip(user.id, common);
      }
      const failedPhotos = await persistSelectedPhotos(trip.id);
      router.replace(entryMode === 'finished' ? `/trip/${trip.id}` : '/trip/active');
      if (failedPhotos) Alert.alert('Trip saved', `${failedPhotos} photo${failedPhotos === 1 ? '' : 's'} could not be added. You can add them again from the trip.`);
    } catch (error) { Alert.alert('Could not save trip', error instanceof Error ? error.message : 'Try again'); }
    finally { setBusy(false); }
  };

  if (!user) return null;
  return <View style={styles.form}>
    {entryMode === 'finished' ? <>
      <SectionTitle number="1" title="When did you fish?" body="Choose the start and finish time for this past trip." />
      <View style={styles.dateGrid}>
        <DateRow label="Start date" value={startedAt} onChange={(date) => setStartedAt(new Date(date.getFullYear(), date.getMonth(), date.getDate(), startedAt.getHours(), startedAt.getMinutes()))} mode="date" />
        <DateRow label="Start time" value={startedAt} onChange={(date) => setStartedAt(new Date(startedAt.getFullYear(), startedAt.getMonth(), startedAt.getDate(), date.getHours(), date.getMinutes()))} mode="time" />
        <DateRow label="End date" value={endedAt} onChange={(date) => setEndedAt(new Date(date.getFullYear(), date.getMonth(), date.getDate(), endedAt.getHours(), endedAt.getMinutes()))} mode="date" />
        <DateRow label="End time" value={endedAt} onChange={(date) => setEndedAt(new Date(endedAt.getFullYear(), endedAt.getMonth(), endedAt.getDate(), date.getHours(), date.getMinutes()))} mode="time" />
      </View>
    </> : null}

    <SectionTitle number={entryMode === 'finished' ? '2' : '1'} title="Where are you fishing?" body="Use GPS or tap the map to drop the pin exactly where you want it." />
    <Field label="Fishing spot" value={spot} onChangeText={setSpot} placeholder="Lake, river, or secret spot" />
    <LocationPickerMap latitude={latitude} longitude={longitude} onLocationChange={setCoordinates} height={230} />
    <PrimaryButton title="Use my current location" variant="secondary" onPress={() => void locate()} />
    <View style={styles.coordinateRow}>
      <Field label="Latitude" value={latitude == null ? '' : String(latitude)} onChangeText={(value) => { const n = Number(value); setLatitude(value && Number.isFinite(n) ? n : null); }} keyboardType="decimal-pad" style={styles.coordinateField} />
      <Field label="Longitude" value={longitude == null ? '' : String(longitude)} onChangeText={(value) => { const n = Number(value); setLongitude(value && Number.isFinite(n) ? n : null); }} keyboardType="decimal-pad" style={styles.coordinateField} />
    </View>

    <SectionTitle number={entryMode === 'finished' ? '3' : '2'} title="How are you fishing?" />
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

    <SectionTitle number={entryMode === 'finished' ? '4' : '3'} title="Conditions" body="We can suggest weather from the trip's location and time. You stay in control." />
    <PrimaryButton title={weatherBusy ? 'Checking conditions…' : 'Suggest from weather'} variant="secondary" busy={weatherBusy} onPress={() => void suggestWeather()} />
    {weather ? <View style={styles.weatherCard}>
      <View style={styles.weatherIcon}><Ionicons name="partly-sunny" size={25} color={colors.accent} /></View>
      <View style={styles.weatherCopy}>
        <Text style={styles.weatherTitle}>{weather.weatherSummary}</Text>
        <Text style={styles.weatherMeta}>{Math.round(weather.airPressureHpa)} hPa · {Math.round(weather.temperatureC)}°C · {Math.round(weather.windSpeedKph)} km/h wind</Text>
        <Text style={styles.source}>Suggested by Open-Meteo · {new Date(weather.observedAt).toLocaleString()}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: weatherAccepted }} onPress={acceptWeather} style={[styles.useButton, weatherAccepted && styles.usedButton]}><Text style={styles.useText}>{weatherAccepted ? 'Used' : 'Use'}</Text></Pressable>
    </View> : null}
    <Field label="Atmospheric pressure (hPa)" value={pressure} onChangeText={(value) => { setPressure(value); setWeatherAccepted(false); }} keyboardType="decimal-pad" placeholder="e.g. 1013" />
    <Field label="Water temperature °C (optional)" value={waterTemperature} onChangeText={setWaterTemperature} keyboardType="decimal-pad" />

    <Pressable accessibilityRole="button" accessibilityState={{ expanded: showMore }} onPress={() => setShowMore((value) => !value)} style={styles.moreButton}>
      <Text style={styles.moreText}>{showMore ? 'Hide extra details' : 'Add targets, friends & notes'}</Text>
      <Ionicons name={showMore ? 'chevron-up' : 'chevron-down'} size={19} color={colors.primaryDark} />
    </Pressable>
    {showMore ? <View style={styles.moreFields}>
      <Field label="Fishing with" value={participants} onChangeText={setParticipants} placeholder="Names, separated by commas" />
      <Field label="Target species" value={targetSpecies} onChangeText={setTargetSpecies} placeholder="Trout, carp…" />
      <Field label="Trip notes" value={notes} onChangeText={setNotes} placeholder="Water clarity, technique, memorable moments…" multiline />
    </View> : null}

    {entryMode === 'finished' ? <>
      <SectionTitle number="5" title="Review the catching" body="Rate how the catching went and leave a short description." />
      <StarRating value={catchRating} onChange={setCatchRating} />
      <Field label="Description" value={catchReview} onChangeText={setCatchReview} maxLength={2000} placeholder="What made the catching good, difficult, or memorable?" multiline />

      <View style={styles.tripPhotosHead}><View style={styles.tripPhotosCopy}><Text style={styles.tripPhotosTitle}>Trip images</Text><Text style={styles.tripPhotosBody}>Upload all the photos you want to keep with this trip.</Text></View>{tripPhotos.length ? <Text style={styles.photoCount}>{tripPhotos.length}</Text> : null}</View>
      <Pressable accessibilityRole="button" accessibilityLabel="Add images from photo library" onPress={() => void addTripPhotos()} style={({ pressed }) => [styles.addImagesButton, pressed && styles.pressed]}>
        <Ionicons name="images-outline" size={24} color={colors.primaryDark} /><Text style={styles.addImagesText}>Add images</Text>
      </Pressable>
      {tripPhotos.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photoStrip}>
        {tripPhotos.map((photo, index) => <View key={`${photo.uri}-${index}`} style={styles.galleryPreview}>
          <Image accessibilityLabel={`Selected trip image ${index + 1} of ${tripPhotos.length}`} source={{ uri: photo.uri }} style={styles.galleryImage} />
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove selected image ${index + 1}`} onPress={() => setTripPhotos((current) => current.filter((_, itemIndex) => itemIndex !== index))} style={styles.removePhoto}><Ionicons name="close" size={19} color={colors.white} /></Pressable>
        </View>)}
      </ScrollView> : null}
    </> : null}

    <PrimaryButton title={entryMode === 'finished' ? 'Save finished trip' : 'Start fishing'} busy={busy} onPress={() => void submit()} />
    <Text style={styles.offlineNote}><Ionicons name="cloud-offline-outline" size={14} /> Your trip saves on this phone first, even without reception.</Text>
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
  weatherCard: { borderRadius: radii.md, backgroundColor: colors.navy, padding: spacing.md, flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  weatherIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#174E62', alignItems: 'center', justifyContent: 'center' },
  weatherCopy: { flex: 1 }, weatherTitle: { color: colors.white, fontSize: 16, fontWeight: '900' },
  weatherMeta: { color: '#DBECEB', fontSize: 13, marginTop: 3 }, source: { color: '#AFCACB', fontSize: 10, marginTop: 4 },
  useButton: { minWidth: 48, minHeight: 42, paddingHorizontal: 10, borderRadius: radii.pill, backgroundColor: colors.accent,
    alignItems: 'center', justifyContent: 'center' }, useText: { color: colors.navyDeep, fontWeight: '900' },
  usedButton: { backgroundColor: '#BDEBE4' },
  moreButton: { minHeight: 52, borderRadius: radii.md, backgroundColor: colors.sand, paddingHorizontal: spacing.md,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, moreText: { color: colors.primaryDark, fontWeight: '800' },
  moreFields: { paddingTop: spacing.sm }, offlineNote: { color: colors.muted, textAlign: 'center', fontSize: 12, lineHeight: 18, marginBottom: spacing.lg },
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
  photoCount: { minWidth: 30, height: 30, borderRadius: 15, color: colors.white, backgroundColor: colors.primary, textAlign: 'center', textAlignVertical: 'center', fontWeight: '900' },
  addImagesButton: { minHeight: 56, borderRadius: radii.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.primary, backgroundColor: colors.primarySoft,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.sm, marginBottom: spacing.sm }, addImagesText: { color: colors.primaryDark, fontSize: 16, fontWeight: '900' },
  photoStrip: { gap: spacing.sm, paddingVertical: spacing.xs, paddingRight: spacing.lg, marginBottom: spacing.md }, galleryPreview: { width: 132, height: 132, borderRadius: radii.md, overflow: 'hidden', backgroundColor: colors.water }, galleryImage: { width: '100%', height: '100%' },
});

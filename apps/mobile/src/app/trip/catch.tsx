import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Image, ScrollView, StyleSheet, Text } from 'react-native';
import { Field, PrimaryButton } from '@/components/ui';
import { spacing } from '@/constants/colors';
import { addCatch, getActiveTrip, savePhoto } from '@/data/database';
import { choosePhoto } from '@/services/media';
import { useAuthStore } from '@/stores/auth-store';
import type { PhotoRecord } from '@/types/models';

export default function Catch() {
  const user = useAuthStore((state) => state.user);
  const [species, setSpecies] = useState(''); const [weight, setWeight] = useState('');
  const [length, setLength] = useState(''); const [photo, setPhoto] = useState<PhotoRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async () => { if (!user) return; const trip = await getActiveTrip(user.id); if (trip) setPhoto(await choosePhoto(trip.id, 'library')); };
  const submit = async () => {
    if (!user) return; const trip = await getActiveTrip(user.id);
    if (!trip || !species.trim()) return Alert.alert('Species required');
    setBusy(true);
    try {
      const item = await addCatch(trip.id, user.id, { species, weight: weight ? Number(weight) : null,
        length: length ? Number(length) : null, photoId: photo?.id ?? null });
      if (photo) await savePhoto(user.id, { ...photo, catchId: item.id });
      router.back();
    } catch (error) { Alert.alert('Could not save catch', error instanceof Error ? error.message : 'Check the values'); }
    finally { setBusy(false); }
  };
  return <ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.help}>Bait, setup, time and GPS are inherited from the active trip.</Text>
    <Field label="Species" value={species} onChangeText={setSpecies} autoFocus />
    <Field label="Weight (kg, optional)" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" />
    <Field label="Length (cm, optional)" value={length} onChangeText={setLength} keyboardType="decimal-pad" />
    {photo ? <Image source={{ uri: photo.localUri }} style={styles.photo} /> : null}
    <PrimaryButton title={photo ? 'Change photo' : 'Add photo'} variant="secondary" onPress={() => void pick()} />
    <PrimaryButton title="Save catch" busy={busy} disabled={!species.trim()} onPress={() => void submit()} />
  </ScrollView>;
}
const styles = StyleSheet.create({ content: { padding: spacing.lg, gap: spacing.md }, help: { lineHeight: 21, color: '#607477' }, photo: { width: '100%', height: 200, borderRadius: 16 } });

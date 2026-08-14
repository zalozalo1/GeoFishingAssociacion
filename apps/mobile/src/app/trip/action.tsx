import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';

import { BaitPicker } from '@/components/bait-picker';
import { Field, PrimaryButton } from '@/components/ui';
import { colors, spacing } from '@/constants/colors';
import { addTripEvent, getActiveTrip } from '@/data/database';
import { useAuthStore } from '@/stores/auth-store';

export default function Action() {
  const { kind } = useLocalSearchParams<{ kind: string }>(); const user = useAuthStore((state) => state.user);
  const [value, setValue] = useState(''); const bait = kind === 'bait';
  const save = async () => {
    if (!user) return;
    const trip = await getActiveTrip(user.id);
    if (!trip || !value.trim()) return Alert.alert(bait ? 'Choose or enter a bait' : 'Enter a note');
    await addTripEvent(trip.id, user.id, bait ? 'bait_change' : 'note', value); router.back();
  };
  if (!user) return null;
  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.title}>{bait ? 'What are you tying on?' : 'What did you notice?'}</Text>
    <Text style={styles.help}>{bait ? 'Pick a bait below or add your own. The next catch will remember it.' : 'Water, weather, technique—short notes are often the most useful later.'}</Text>
    {bait ? <BaitPicker value={value} onChange={setValue} /> : <Field label="Trip note" value={value} onChangeText={setValue} multiline autoFocus placeholder="Add an observation…" />}
    <PrimaryButton title={bait ? 'Use this bait' : 'Save note'} onPress={() => void save()} />
  </ScrollView>;
}
const styles = StyleSheet.create({ content: { padding: spacing.lg, paddingBottom: 40 }, title: { color: colors.ink, fontSize: 28, fontWeight: '900', letterSpacing: -0.6 }, help: { color: colors.muted, lineHeight: 21, marginTop: 6, marginBottom: 22 } });

import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TripEntryForm } from '@/components/trip-entry-form';
import { EmptyState } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { getTrip } from '@/data/database';
import { useAuthStore } from '@/stores/auth-store';
import type { Trip } from '@/types/models';

export default function EditFishingTripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((state) => state.user);
  const [trip, setTrip] = useState<Trip | null>();

  useEffect(() => {
    if (!id || !user) return;
    void getTrip(id, user.id).then(setTrip);
  }, [id, user]);

  if (trip === undefined) return <View style={styles.loading}><ActivityIndicator color={colors.primary} size="large" /></View>;
  if (!trip) return <EmptyState title="Trip not found" body="It may have been deleted or belong to another account." />;

  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <View style={styles.hero}>
      <View style={styles.icon}><Ionicons color={colors.navyDeep} name="create-outline" size={30} /></View>
      <Text style={styles.eyebrow}>EDIT FISHING TRIP</Text>
      <Text style={styles.title}>{trip.spotName}</Text>
      <Text style={styles.subtitle}>Update any detail below. Your existing photos and trip history stay in place.</Text>
    </View>
    <TripEntryForm trip={trip} />
  </ScrollView>;
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  content: { padding: spacing.md, paddingBottom: 52 },
  hero: { minHeight: 168, borderRadius: radii.lg, overflow: 'hidden', backgroundColor: colors.navy, padding: spacing.lg, justifyContent: 'flex-end', marginBottom: spacing.lg },
  icon: { position: 'absolute', right: 20, top: 20, width: 62, height: 62, borderRadius: 31, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { color: '#BDEBE4', fontSize: 12, fontWeight: '900', letterSpacing: 1.5 },
  title: { color: colors.white, fontSize: 29, lineHeight: 33, fontWeight: '900', marginTop: 5, paddingRight: 70, letterSpacing: -0.7 },
  subtitle: { color: '#DCEBEA', lineHeight: 20, marginTop: 7, maxWidth: 315 },
});

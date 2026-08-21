import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { TripEntryForm } from '@/components/trip-entry-form';
import { ErrorState, InlineError, LoadingState } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { useTripDetailsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';

export default function EditFishingTripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((state) => state.user);
  const tripQuery = useTripDetailsQuery(id, Boolean(user));
  if (!user) return null;
  if (tripQuery.isPending) return <View style={styles.loading}><LoadingState label="Loading fishing trip" /></View>;
  if (tripQuery.isError && !tripQuery.data) return <View style={styles.loading}><ErrorState title="Trip unavailable"
    body={tripQuery.error.message} onRetry={() => void tripQuery.refetch()} /></View>;
  const trip = tripQuery.data.trip;

  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    {tripQuery.isError ? <InlineError body={tripQuery.error.message} onRetry={() => void tripQuery.refetch()} /> : null}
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
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: spacing.md, paddingBottom: 52 },
  hero: { minHeight: 168, borderRadius: radii.lg, overflow: 'hidden', backgroundColor: colors.navy, padding: spacing.lg, justifyContent: 'flex-end', marginBottom: spacing.lg },
  icon: { position: 'absolute', right: 20, top: 20, width: 62, height: 62, borderRadius: 31, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { color: '#BDEBE4', fontSize: 12, fontWeight: '900', letterSpacing: 1.5 },
  title: { color: colors.white, fontSize: 29, lineHeight: 33, fontWeight: '900', marginTop: 5, paddingRight: 70, letterSpacing: -0.7 },
  subtitle: { color: '#DCEBEA', lineHeight: 20, marginTop: 7, maxWidth: 315 },
});

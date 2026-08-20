import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState } from '@/components/ui';
import { TripPostCard } from '@/components/trip-post-card';
import { colors, radii, spacing } from '@/constants/colors';
import { deleteTrip, listTripFeedItems } from '@/data/database';
import { useAuthStore } from '@/stores/auth-store';
import type { TripFeedItem } from '@/types/models';

export default function Trips() {
  const user = useAuthStore((state) => state.user);
  const [trips, setTrips] = useState<TripFeedItem[]>([]);
  const load = useCallback(() => user ? listTripFeedItems(user.id).then(setTrips) : Promise.resolve(), [user]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!user) return null;
  const confirmDelete = (item: TripFeedItem) => Alert.alert(
    `Delete ${item.spotName}?`,
    `This removes the trip, ${item.catchCount ?? 0} catches and ${item.photoCount} photos from your journal and synced devices.`,
    [{ text: 'Keep trip', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await deleteTrip(item.id, user.id); await load(); }
      catch (error) { Alert.alert('Could not delete trip', error instanceof Error ? error.message : 'Try again'); }
    } }],
  );
  return <SafeAreaView style={styles.safe} edges={['top']}><FlatList
    data={trips} keyExtractor={(item) => item.id} contentContainerStyle={styles.content}
    ItemSeparatorComponent={() => <View style={styles.separator} />}
    ListHeaderComponent={<View style={styles.header}>
      <View><Text style={styles.eyebrow}>YOUR WATER STORIES</Text><Text style={styles.title}>Journal</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Add fishing trip" onPress={() => router.push('/trip/log')} style={styles.addButton}>
        <Ionicons name="add" size={25} color={colors.white} />
      </Pressable>
    </View>}
    ListEmptyComponent={<EmptyState title="Your journal is waiting" body="Add a fishing trip to start your collection." />}
    renderItem={({ item }) => <TripPostCard item={item} userName={user.name} onOpen={() => router.push(`/trip/${item.id}`)} onEdit={() => router.push({ pathname: '/trip/edit', params: { id: item.id } })} onDelete={() => confirmDelete(item)} />}
  /></SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface }, content: { paddingBottom: 36 }, separator: { height: 10, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  eyebrow: { color: colors.primary, fontSize: 11, fontWeight: '900', letterSpacing: 1.3 }, title: { color: colors.ink, fontSize: 32, fontWeight: '900', letterSpacing: -0.8 },
  addButton: { width: 48, height: 48, borderRadius: radii.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
});

import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState, ErrorState, InlineError, LoadingState } from '@/components/ui';
import { TripPostCard } from '@/components/trip-post-card';
import { colors, radii, spacing } from '@/constants/colors';
import { useDeleteTripMutation, useTripsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';
import type { TripFeedItem } from '@/types/models';

export default function Trips() {
  const user = useAuthStore((state) => state.user);
  const tripsQuery = useTripsQuery(Boolean(user));
  const deleteMutation = useDeleteTripMutation();
  const trips = useMemo(() => tripsQuery.data?.pages.flatMap((page) => page.items) ?? [], [tripsQuery.data]);
  if (!user) return null;
  if (tripsQuery.isPending) return <SafeAreaView style={styles.safe}><LoadingState label="Loading your journal" /></SafeAreaView>;
  if (tripsQuery.isError && !tripsQuery.data) return <SafeAreaView style={styles.safe}>
    <ErrorState body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} />
  </SafeAreaView>;
  const confirmDelete = (item: TripFeedItem) => Alert.alert(
    `Delete ${item.spotName}?`,
    `This removes the trip, ${item.catchCount ?? 0} catches and ${item.photoCount} photos from your account.`,
    [{ text: 'Keep trip', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await deleteMutation.mutateAsync({ id: item.id, version: item.version, photoCount: item.photoCount }); }
      catch (error) { Alert.alert('Could not delete trip', error instanceof Error ? error.message : 'Try again'); }
    } }],
  );
  return <SafeAreaView style={styles.safe} edges={['top']}><FlatList
    data={trips} keyExtractor={(item) => item.id} contentContainerStyle={styles.content}
    refreshControl={<RefreshControl refreshing={tripsQuery.isRefetching && !tripsQuery.isFetchingNextPage}
      onRefresh={() => void tripsQuery.refetch()} tintColor={colors.primary} />}
    onEndReached={() => { if (tripsQuery.hasNextPage && !tripsQuery.isFetchingNextPage) void tripsQuery.fetchNextPage(); }}
    onEndReachedThreshold={0.4}
    ItemSeparatorComponent={() => <View style={styles.separator} />}
    ListHeaderComponent={<View>
      <View style={styles.header}>
        <View><Text style={styles.eyebrow}>YOUR WATER STORIES</Text><Text style={styles.title}>Journal</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Add fishing trip" onPress={() => router.push('/trip/log')} style={styles.addButton}>
          <Ionicons name="add" size={25} color={colors.white} />
        </Pressable>
      </View>
      {tripsQuery.isRefetchError ? <View style={styles.inlineError}><InlineError body={tripsQuery.error.message}
        onRetry={() => void tripsQuery.refetch()} /></View> : null}
    </View>}
    ListFooterComponent={tripsQuery.isFetchingNextPage
      ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} />
      : tripsQuery.isFetchNextPageError
        ? <View style={styles.inlineError}><InlineError body={tripsQuery.error.message}
          onRetry={() => void tripsQuery.fetchNextPage()} /></View>
        : null}
    ListEmptyComponent={<EmptyState title="Your journal is waiting" body="Add a fishing trip to start your collection." />}
    renderItem={({ item }) => <TripPostCard item={item} ownerId={user.id} userName={user.name} onOpen={() => router.push(`/trip/${item.id}`)} onEdit={() => router.push({ pathname: '/trip/edit', params: { id: item.id } })} onDelete={() => confirmDelete(item)} />}
  /></SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface }, content: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingBottom: 36, flexGrow: 1 }, separator: { height: 10, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  eyebrow: { color: colors.primary, fontSize: 11, fontWeight: '900', letterSpacing: 1.3 }, title: { color: colors.ink, fontSize: 32, fontWeight: '900', letterSpacing: -0.8 },
  addButton: { width: 48, height: 48, borderRadius: radii.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  footerLoader: { paddingVertical: spacing.lg },
  inlineError: { paddingHorizontal: spacing.md },
});

import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState, ErrorState, InlineError, LoadingState } from '@/components/ui';
import { TripPostCard } from '@/components/trip-post-card';
import { colors, radii, spacing } from '@/constants/colors';
import { useTripCardActions } from '@/hooks/use-trip-actions';
import { useTripsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';

export default function Trips() {
  const user = useAuthStore((state) => state.user);
  const tripsQuery = useTripsQuery('community', Boolean(user));
  const { confirmDelete, react } = useTripCardActions();
  const trips = useMemo(() => tripsQuery.data?.pages.flatMap((page) => page.items) ?? [], [tripsQuery.data]);
  if (!user) return null;
  if (tripsQuery.isPending) return <SafeAreaView style={styles.safe}><LoadingState label="Loading the journal" /></SafeAreaView>;
  if (tripsQuery.isError && !tripsQuery.data) return <SafeAreaView style={styles.safe}>
    <ErrorState body={tripsQuery.error.message} onRetry={() => void tripsQuery.refetch()} />
  </SafeAreaView>;
  return <SafeAreaView style={styles.safe} edges={['top']}><FlatList
    data={trips} keyExtractor={(item) => item.id} contentContainerStyle={styles.content}
    refreshControl={<RefreshControl refreshing={tripsQuery.isRefetching && !tripsQuery.isFetchingNextPage}
      onRefresh={() => void tripsQuery.refetch()} tintColor={colors.primary} />}
    onEndReached={() => { if (tripsQuery.hasNextPage && !tripsQuery.isFetchingNextPage) void tripsQuery.fetchNextPage(); }}
    onEndReachedThreshold={0.4}
    ItemSeparatorComponent={() => <View style={styles.separator} />}
    ListHeaderComponent={<View>
      <View style={styles.header}>
        <View><Text style={styles.eyebrow}>WATER STORIES</Text><Text style={styles.title}>Journal</Text></View>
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
    ListEmptyComponent={<EmptyState title="No trips shared yet"
      body="When a member saves a fishing trip it appears here for everyone. Yours are collected on your profile." />}
    renderItem={({ item }) => <TripPostCard
      item={item}
      onDelete={() => confirmDelete(item)}
      onEdit={() => router.push({ pathname: '/trip/edit', params: { id: item.id } })}
      onOpen={() => router.push(`/trip/${item.id}`)}
      onOpenComments={() => router.push({ pathname: '/trip/comments', params: { id: item.id } })}
      onReact={(reaction) => void react(item, reaction)}
      viewerId={user.id}
    />}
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

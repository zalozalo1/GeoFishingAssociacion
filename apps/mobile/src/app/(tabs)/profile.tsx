import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TripPostCard } from '@/components/trip-post-card';
import { Card, EmptyState, InlineError, PrimaryButton, ScreenHeader } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { useTripCardActions } from '@/hooks/use-trip-actions';
import { useJournalOverviewQuery, useTripsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';

export default function Profile() {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const refreshProfile = useAuthStore((state) => state.refreshProfile);
  const busy = useAuthStore((state) => state.busy);
  const error = useAuthStore((state) => state.error);
  // The same shared-feed endpoint, narrowed to this member. The counts come from the
  // overview query -- already cached by the home screen -- because a total taken from the
  // loaded pages would understate it for anyone who has not scrolled to the end.
  const tripsQuery = useTripsQuery('mine', Boolean(user));
  const overview = useJournalOverviewQuery(Boolean(user));
  const { confirmDelete, react } = useTripCardActions();
  const trips = useMemo(() => tripsQuery.data?.pages.flatMap((page) => page.items) ?? [], [tripsQuery.data]);

  if (!user) return null;
  const refreshAll = () => {
    void refreshProfile();
    void tripsQuery.refetch();
    void overview.refetch();
  };

  return <SafeAreaView style={styles.safe} edges={['top']}>
    <FlatList
      contentContainerStyle={styles.content}
      data={trips}
      keyExtractor={(item) => item.id}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      refreshControl={<RefreshControl
        refreshing={busy || (tripsQuery.isRefetching && !tripsQuery.isFetchingNextPage)}
        onRefresh={refreshAll}
        tintColor={colors.primary}
      />}
      onEndReached={() => { if (tripsQuery.hasNextPage && !tripsQuery.isFetchingNextPage) void tripsQuery.fetchNextPage(); }}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={<View style={styles.headerBlock}>
        <ScreenHeader eyebrow="Association member" title="Profile" />
        <Card>
          <Text style={styles.name}>{user.name}</Text>
          <Text style={styles.meta}>{user.email}</Text>
          <Text style={styles.badge}>{user.status}</Text>
          {overview.data ? <View style={styles.stats}>
            <View style={styles.stat}>
              <Text style={styles.statNumber}>{overview.data.totalTrips}</Text>
              <Text style={styles.statLabel}>trips shared</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.stat}>
              <Text style={styles.statNumber}>{overview.data.totalCatches}</Text>
              <Text style={styles.statLabel}>catches logged</Text>
            </View>
          </View> : null}
        </Card>
        {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        <PrimaryButton title="Refresh account" busy={busy} onPress={() => void refreshProfile()} />
        <PrimaryButton title="Sign out" variant="secondary" disabled={busy} onPress={async () => {
          await logout();
          router.replace('/(auth)/login');
        }} />

        <View style={styles.sectionRow}>
          <Text style={styles.section}>Your trips</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Add fishing trip"
            onPress={() => router.push('/trip/log')} style={styles.addButton}>
            <Ionicons name="add" size={22} color={colors.white} />
          </Pressable>
        </View>
        {tripsQuery.isError ? <InlineError body={tripsQuery.error.message}
          onRetry={() => void tripsQuery.refetch()} /> : null}
      </View>}
      ListFooterComponent={tripsQuery.isFetchingNextPage
        ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} />
        : tripsQuery.isFetchNextPageError
          ? <View style={styles.footerError}><InlineError body={tripsQuery.error.message}
            onRetry={() => void tripsQuery.fetchNextPage()} /></View>
          : null}
      ListEmptyComponent={tripsQuery.isPending
        ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} />
        : <EmptyState title="No trips yet"
          body="Save a fishing trip and it appears here, and on the club journal for every member." />}
      renderItem={({ item }) => <TripPostCard
        item={item}
        onDelete={() => confirmDelete(item)}
        onEdit={() => router.push({ pathname: '/trip/edit', params: { id: item.id } })}
        onOpen={() => router.push(`/trip/${item.id}`)}
        onOpenComments={() => router.push({ pathname: '/trip/comments', params: { id: item.id } })}
        onReact={(reaction) => void react(item, reaction)}
        viewerId={user.id}
      />}
    />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingBottom: 36, flexGrow: 1 },
  headerBlock: { padding: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md },
  separator: { height: 10, backgroundColor: colors.background },
  name: { fontSize: 22, fontWeight: '900', color: colors.ink },
  meta: { color: colors.muted, marginTop: 5 },
  badge: { alignSelf: 'flex-start', color: colors.primary, fontWeight: '800', marginTop: 16, textTransform: 'uppercase' },
  stats: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  stat: { flex: 1, alignItems: 'center' },
  statDivider: { width: 1, alignSelf: 'stretch', backgroundColor: colors.border },
  statNumber: { fontSize: 24, fontWeight: '900', color: colors.ink },
  statLabel: { color: colors.muted, fontSize: 12, marginTop: 2 },
  error: { color: colors.danger, textAlign: 'center' },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm },
  section: { color: colors.ink, fontSize: 20, fontWeight: '900' },
  addButton: { width: 42, height: 42, borderRadius: radii.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  footerLoader: { paddingVertical: spacing.lg },
  footerError: { paddingHorizontal: spacing.lg },
});

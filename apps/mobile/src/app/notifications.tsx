import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthenticatedAvatar } from '@/components/authenticated-avatar';
import { EmptyState, ErrorState } from '@/components/ui';
import { colors, layout, radii, spacing, type } from '@/constants/theme';
import {
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotificationsQuery,
} from '@/hooks/use-notifications';
import { useTranslation } from '@/i18n/use-translation';
import type { ActivityNotification } from '@/types/models';
import { relativeTime } from '@/utils/format';

export default function NotificationsScreen() {
  const { language, t } = useTranslation();
  const query = useNotificationsQuery();
  const markRead = useMarkNotificationReadMutation();
  const markAll = useMarkAllNotificationsReadMutation();
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? [],
    [query.data],
  );
  const unread = query.data?.pages[0]?.unreadCount ?? 0;

  const open = (item: ActivityNotification) => {
    if (!item.readAt) void markRead.mutateAsync(item.id).catch(() => undefined);
    router.push({
      pathname: '/trip/[id]',
      params: {
        id: item.tripId,
        ...(item.kind === 'trip_reaction' ? {} : { comments: '1' }),
      },
    });
  };

  if (query.isError && !query.data) return <ErrorState
    title={t('Notifications unavailable')}
    body={query.error.message}
    onRetry={() => void query.refetch()}
  />;

  return <SafeAreaView edges={['bottom']} style={styles.safe}>
    <View style={styles.toolbar}>
      <View style={styles.toolbarCopy}>
        <Text style={styles.heading}>{t('Activity')}</Text>
        <Text style={styles.hint}>{unread ? t('%{count} unread', { count: unread }) : t('You are all caught up')}</Text>
      </View>
      {unread ? <Pressable
        accessibilityRole="button"
        disabled={markAll.isPending}
        onPress={() => void markAll.mutateAsync().catch(() => undefined)}
        style={({ pressed }) => [styles.markAll, pressed && styles.pressed]}
      >
        <Ionicons color={colors.primary} name="checkmark-done" size={18} />
        <Text style={styles.markAllText}>{t('Mark all read')}</Text>
      </Pressable> : null}
    </View>

    <FlatList
      contentContainerStyle={[styles.content, !items.length && styles.emptyContent]}
      data={items}
      keyExtractor={(item) => String(item.id)}
      onEndReached={() => {
        if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
      }}
      onEndReachedThreshold={0.4}
      refreshControl={<RefreshControl
        refreshing={query.isRefetching && !query.isFetchingNextPage}
        onRefresh={() => void query.refetch()}
        tintColor={colors.primary}
      />}
      ListEmptyComponent={query.isPending
        ? <ActivityIndicator accessibilityLabel={t('Loading notifications')} color={colors.primary} />
        : <EmptyState
          icon="notifications-outline"
          title={t('No notifications yet')}
          body={t('Reactions, comments, and replies to your trips will appear here.')}
        />}
      ListFooterComponent={query.isFetchingNextPage
        ? <ActivityIndicator color={colors.primary} style={styles.footer} />
        : null}
      renderItem={({ item }) => <Pressable
        accessibilityHint={t('Opens the related trip')}
        accessibilityLabel={notificationText(item, t)}
        accessibilityRole="button"
        onPress={() => open(item)}
        style={({ pressed }) => [
          styles.row,
          !item.readAt && styles.rowUnread,
          pressed && styles.pressed,
        ]}
      >
        <View style={styles.avatarWrap}>
          <AuthenticatedAvatar
            image={item.actor.avatar}
            name={item.actor.name}
            ownerId={item.actor.id}
            size={44}
          />
          <View style={styles.kindIcon}>
            <Ionicons
              color={colors.white}
              name={item.kind === 'trip_reaction' ? 'heart' : 'chatbubble'}
              size={12}
            />
          </View>
        </View>
        <View style={styles.copy}>
          <Text style={[styles.message, !item.readAt && styles.messageUnread]}>
            {notificationText(item, t)}
          </Text>
          <Text style={styles.time}>{relativeTime(item.updatedAt, language)}</Text>
        </View>
        {!item.readAt ? <View accessibilityLabel={t('Unread')} style={styles.unreadDot} /> : null}
        <Ionicons color={colors.faint} name="chevron-forward" size={17} />
      </Pressable>}
    />
  </SafeAreaView>;
}

function notificationText(
  item: ActivityNotification,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  if (item.kind === 'trip_reaction') {
    return t('%{name} reacted to your trip at %{spot}', {
      name: item.actor.name,
      spot: item.tripSpotName,
    });
  }
  if (item.kind === 'comment_reply') {
    return t('%{name} replied to your comment at %{spot}', {
      name: item.actor.name,
      spot: item.tripSpotName,
    });
  }
  return t('%{name} commented on your trip at %{spot}', {
    name: item.actor.name,
    spot: item.tripSpotName,
  });
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  toolbar: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
  },
  toolbarCopy: { flex: 1, gap: 2 },
  heading: { ...type.heading, color: colors.ink },
  hint: { ...type.caption, color: colors.muted },
  markAll: {
    minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.primaryFaint,
  },
  markAllText: { ...type.caption, fontWeight: '700', color: colors.primaryDark },
  content: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    paddingHorizontal: spacing.md, paddingBottom: spacing.xxl, gap: spacing.sm,
  },
  emptyContent: { flexGrow: 1, justifyContent: 'center' },
  row: {
    minHeight: 76, flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.borderSoft,
  },
  rowUnread: { backgroundColor: colors.primaryFaint, borderColor: colors.primarySoft },
  avatarWrap: { position: 'relative' },
  kindIcon: {
    position: 'absolute', right: -3, bottom: -3, width: 20, height: 20,
    borderRadius: 10, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.coral, borderWidth: 2, borderColor: colors.surface,
  },
  copy: { flex: 1, gap: 3 },
  message: { ...type.callout, color: colors.inkSoft },
  messageUnread: { fontWeight: '700', color: colors.ink },
  time: { ...type.caption, color: colors.muted },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.coral },
  pressed: { opacity: 0.75 },
  footer: { paddingVertical: spacing.xl },
});

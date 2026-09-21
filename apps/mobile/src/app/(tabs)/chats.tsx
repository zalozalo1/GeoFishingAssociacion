import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ChatListItem } from "@/components/chat-list-item";
import {
  EmptyState,
  ErrorState,
  FloatingActionButton,
  InlineError,
} from "@/components/ui";
import { colors, layout, spacing, type } from "@/constants/theme";
import { prefetchChatRoom, useChatsQuery } from "@/hooks/use-chats";
import { useTranslation } from "@/i18n/use-translation";
import type { ChatSummary } from "@/services/chat-contract";
import { useAuthStore } from "@/stores/auth-store";

export default function ChatsScreen() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const client = useQueryClient();
  const query = useChatsQuery(Boolean(user));
  const [refreshing, setRefreshing] = useState(false);
  const chats = useMemo(() => {
    const byId = new Map<string, ChatSummary>();
    for (const chat of query.data?.pages.flatMap((page) => page.items) ?? [])
      byId.set(chat.id, chat);
    return [...byId.values()].sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt),
    );
  }, [query.data]);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    // Each room warms details and its first message page in parallel. Keep the
    // background queue small so the list and a tapped room retain priority.
    void (async () => {
      for (const chat of chats.slice(0, 3)) {
        if (cancelled) break;
        await prefetchChatRoom(client, chat.id);
      }
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, [chats, client, user]);
  const warm = useCallback((chat: ChatSummary) => {
    void prefetchChatRoom(client, chat.id).catch(() => undefined);
  }, [client]);
  const open = useCallback((chat: ChatSummary) => {
    router.push({ pathname: "/chat/[id]", params: { id: chat.id } });
  }, []);

  if (!user) return null;
  if (query.isError && !query.data)
    return (
      <SafeAreaView edges={["top"]} style={styles.safe}>
        <ErrorState
          body={query.error.message}
          onRetry={() => void query.refetch()}
        />
      </SafeAreaView>
    );

  return (
    <SafeAreaView edges={["top"]} style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.title}>{t("Chats")}</Text>
        <Text style={styles.subtitle}>
          {t("Direct messages, groups, and the whole community")}
        </Text>
      </View>
      <FlatList
        contentContainerStyle={styles.content}
        data={chats}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={
          query.isPending ? (
            <ActivityIndicator
              color={colors.primary}
              size="large"
              style={styles.loader}
            />
          ) : (
            <EmptyState
              body={t(
                "Start a private or group conversation with other members.",
              )}
              icon="chatbubbles-outline"
              title={t("No conversations yet")}
            />
          )
        }
        ListFooterComponent={
          query.isFetchingNextPage ? (
            <ActivityIndicator color={colors.primary} style={styles.footer} />
          ) : query.isFetchNextPageError ? (
            <View style={styles.inline}>
              <InlineError
                body={query.error.message}
                onRetry={() => void query.fetchNextPage()}
              />
            </View>
          ) : null
        }
        ListHeaderComponent={
          query.isRefetchError ? (
            <View style={styles.inline}>
              <InlineError
                body={query.error.message}
                onRetry={() => void query.refetch()}
              />
            </View>
          ) : null
        }
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage)
            void query.fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            onRefresh={() => {
              setRefreshing(true);
              void query.refetch().finally(() => setRefreshing(false));
            }}
            refreshing={refreshing}
            tintColor={colors.primary}
          />
        }
        renderItem={({ item }) => (
          <ChatListItem
            chat={item}
            onPress={() => open(item)}
            onPressIn={() => warm(item)}
            viewerId={user.id}
          />
        )}
      />
      <View pointerEvents="box-none" style={styles.fab}>
        <FloatingActionButton
          icon="create-outline"
          label={t("New chat")}
          onPress={() => router.push("/chat/new")}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    width: "100%",
    maxWidth: layout.maxWidth,
    alignSelf: "center",
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  title: { ...type.display, color: colors.ink },
  subtitle: { ...type.callout, color: colors.muted },
  content: {
    width: "100%",
    maxWidth: layout.maxWidth,
    alignSelf: "center",
    flexGrow: 1,
    paddingBottom: 96,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 84,
    backgroundColor: colors.borderSoft,
  },
  loader: { paddingVertical: spacing.huge },
  footer: { paddingVertical: spacing.xl },
  inline: { padding: spacing.md },
  fab: { position: "absolute", right: spacing.lg, bottom: spacing.lg },
});

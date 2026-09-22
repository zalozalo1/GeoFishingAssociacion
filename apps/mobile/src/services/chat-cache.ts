import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import type {
  ChatDetails,
  ChatEvent,
  ChatEventPage,
  ChatListPage,
  ChatMessage,
  ChatMessagePage,
} from "./chat-contract";
import { mergeChatEvents, orderAndDedupeMessages } from "./chat-state";

export const chatKeys = {
  root: ["chats"] as const,
  lists: ["chats", "list"] as const,
  detail: (chatId: string) => ["chats", "detail", chatId] as const,
  messages: (chatId: string) => ["chats", "messages", chatId] as const,
  reactions: (chatId: string) => ["chats", "reactions", chatId] as const,
  eventCursor: (chatId: string) => ["chats", "event-cursor", chatId] as const,
};

type ChatListData = InfiniteData<ChatListPage, string | null>;
export type ChatMessageData = InfiniteData<ChatMessagePage, number | null>;

/** An authoritative 404 means room access ended; stale history must stop rendering. */
export function removeCachedChat(client: QueryClient, chatId: string): void {
  for (const query of client.getQueryCache().findAll({
    predicate: (candidate) => candidate.queryKey[0] === "chats" && candidate.queryKey[2] === chatId,
  })) {
    // Keep an observed error query in place. Removing it would let the next render
    // create a pending query and repeatedly retry the same authoritative denial.
    if (query.getObserversCount()) query.setState({ data: undefined });
    else client.removeQueries({ queryKey: query.queryKey, exact: true });
  }
  client.setQueryData<ChatListData>(chatKeys.lists, (data) => {
    if (!data) return data;
    const unread = data.pages.flatMap((page) => page.items).find((item) => item.id === chatId)?.unreadCount ?? 0;
    return { ...data, pages: data.pages.map((page) => ({
      ...page, items: page.items.filter((item) => item.id !== chatId),
      totalUnread: Math.max(0, page.totalUnread - unread),
    })) };
  });
}

export function patchChatLists(
  client: QueryClient,
  details: ChatDetails,
): void {
  client.setQueryData<ChatListData>(chatKeys.lists, (data) => {
    if (!data) return data;
    let previousUnread = 0;
    const without = data.pages.map((page) => ({
      ...page,
      items: page.items.filter((item) => {
        if (item.id === details.id) previousUnread = item.unreadCount;
        return item.id !== details.id;
      }),
    }));
    const first = without[0];
    if (!first) return data;
    return {
      ...data,
      pages: [
        {
          ...first,
          items: [details, ...first.items],
          totalUnread: Math.max(
            0,
            first.totalUnread - previousUnread + details.unreadCount,
          ),
        },
        ...without.slice(1),
      ],
    };
  });
}

export function patchCachedMessage(
  client: QueryClient,
  chatId: string,
  message: ChatMessage,
): void {
  client.setQueryData<ChatMessageData>(chatKeys.messages(chatId), (data) => {
    if (!data) return data;
    const first = data.pages[0];
    if (!first) return data;
    const all = orderAndDedupeMessages([
      ...data.pages.flatMap((page) => page.items),
      message,
    ]);
    const pageSizes = data.pages.map((page) => page.items.length);
    pageSizes[0] = Math.max(pageSizes[0] ?? 0, Math.min(40, all.length));
    let offset = 0;
    const pages = data.pages.map((page, index) => {
      const size = pageSizes[index] ?? 0;
      const items = all.slice(offset, offset + size);
      offset += size;
      return { ...page, items };
    });
    if (offset < all.length)
      pages[pages.length - 1]!.items.push(...all.slice(offset));
    return { ...data, pages };
  });
}

function patchMessageFromEvents(
  client: QueryClient,
  chatId: string,
  events: readonly ChatEvent[],
  after: number,
): { lastEventSequence: number; hasGap: boolean; readReceiptChanged: boolean } {
  const cached = client.getQueryData<ChatMessageData>(
    chatKeys.messages(chatId),
  );
  const current = cached?.pages.flatMap((page) => page.items) ?? [];
  const merged = mergeChatEvents(current, events, after);
  if (!merged.hasGap) {
    for (const event of events) {
      if (event.message) patchCachedMessage(client, chatId, event.message);
      if (event.chat) {
        client.setQueryData(chatKeys.detail(chatId), event.chat);
        patchChatLists(client, event.chat);
      }
    }
  }
  return {
    lastEventSequence: merged.lastEventSequence,
    hasGap: merged.hasGap,
    // A read event carries the updated chat cursor, not fresh message snapshots. The
    // room page therefore has to rehydrate `seen_by_user_ids` from canonical REST data.
    readReceiptChanged:
      !merged.hasGap &&
      events.some((event) => event.type === "chat.read.updated"),
  };
}

interface CatchupEntry {
  promise: Promise<void>;
  requested: boolean;
  isCurrent: () => boolean;
}

const catchupsByClient = new WeakMap<QueryClient, Map<string, CatchupEntry>>();

export const CHAT_CACHE_TIME = 30 * 60_000;

async function invalidateChatSnapshot(
  client: QueryClient,
  chatId: string,
): Promise<void> {
  await Promise.all([
    client.invalidateQueries(
      { queryKey: chatKeys.messages(chatId), refetchType: "all" },
      { throwOnError: true },
    ),
    client.invalidateQueries(
      { queryKey: chatKeys.detail(chatId), refetchType: "all" },
      { throwOnError: true },
    ),
    client.invalidateQueries({ queryKey: chatKeys.lists }),
  ]);
}

/** Fetch and apply ordered canonical events; concurrent socket signals join one catch-up. */
export function catchUpChatEvents(
  client: QueryClient,
  chatId: string,
  getChatEvents: (chatId: string, after: number) => Promise<ChatEventPage>,
): Promise<void> {
  let catchups = catchupsByClient.get(client);
  if (!catchups) {
    catchups = new Map();
    catchupsByClient.set(client, catchups);
  }
  const snapshotQuery = client
    .getQueryCache()
    .find({ queryKey: chatKeys.messages(chatId) });
  if (!snapshotQuery) return Promise.resolve();
  const isCurrent = () =>
    client.getQueryCache().find({ queryKey: chatKeys.messages(chatId) }) ===
    snapshotQuery;
  const current = catchups.get(chatId);
  if (current?.isCurrent()) {
    // A signal received during the current REST request must cause one more pass. Merely
    // joining the in-flight promise can lose an event that committed just after its read.
    current.requested = true;
    return current.promise;
  }

  client.setQueryDefaults(chatKeys.eventCursor(chatId), {
    gcTime: CHAT_CACHE_TIME,
  });
  const entry: CatchupEntry = {
    requested: true,
    promise: Promise.resolve(),
    isCurrent,
  };
  entry.promise = (async () => {
    let changed = false;
    do {
      entry.requested = false;
      let after =
        client.getQueryData<number>(chatKeys.eventCursor(chatId)) ??
        client.getQueryData<ChatMessageData>(chatKeys.messages(chatId))
          ?.pages[0]?.latestEventSequence ??
        0;
      for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
        const page = await getChatEvents(chatId, after);
        // Logging out or clearing this room invalidates every in-flight catch-up.
        if (!isCurrent()) return;
        changed ||= page.items.length > 0 || page.resyncRequired;
        if (page.resyncRequired) {
          await invalidateChatSnapshot(client, chatId);
          if (!isCurrent()) return;
          client.setQueryData(
            chatKeys.eventCursor(chatId),
            page.latestEventSequence,
          );
          break;
        }
        const result = patchMessageFromEvents(
          client,
          chatId,
          page.items,
          after,
        );
        if (result.hasGap) {
          await invalidateChatSnapshot(client, chatId);
          if (!isCurrent()) return;
          client.setQueryData(
            chatKeys.eventCursor(chatId),
            page.latestEventSequence,
          );
          break;
        }
        const previous = after;
        after = result.lastEventSequence;
        client.setQueryData(chatKeys.eventCursor(chatId), after);
        if (result.readReceiptChanged) {
          await client.invalidateQueries({
            queryKey: chatKeys.messages(chatId),
            refetchType: "active",
          });
        }
        if (page.nextAfter === null) break;
        if (after <= previous) {
          await invalidateChatSnapshot(client, chatId);
          if (!isCurrent()) return;
          client.setQueryData(
            chatKeys.eventCursor(chatId),
            page.latestEventSequence,
          );
          break;
        }
        if (pageNumber === 19) entry.requested = true;
      }
    } while (entry.requested && isCurrent());
    if (changed) await client.invalidateQueries({ queryKey: chatKeys.lists });
  })().finally(() => {
    if (catchups?.get(chatId) === entry) catchups.delete(chatId);
  });
  catchups.set(chatId, entry);
  return entry.promise;
}

export function seedChatEventCursor(
  client: QueryClient,
  chatId: string,
  sequence: number,
): void {
  client.setQueryDefaults(chatKeys.eventCursor(chatId), {
    gcTime: CHAT_CACHE_TIME,
  });
  if (client.getQueryData(chatKeys.eventCursor(chatId)) === undefined) {
    client.setQueryData(chatKeys.eventCursor(chatId), sequence);
  }
}

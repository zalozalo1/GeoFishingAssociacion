import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";

import {
  addChatMembers,
  clearMessageReaction,
  createDirectChat,
  createGroupChat,
  editChatMessage,
  getChat,
  getChatEvents,
  getChatMessages,
  getChats,
  leaveChat,
  markChatRead,
  removeChatMember,
  reportChatMessage,
  sendChatMessage,
  setChatBlock,
  setChatMemberRole,
  setChatMuted,
  setMessageReaction,
  unsendChatMessage,
  updateChat,
} from "@/services/chat-api";
import {
  type ChatDetails,
  type ChatEvent,
  type ChatListPage,
  type ChatMessage,
  type ChatMessagePage,
  type ChatReaction,
  type ChatReportCategory,
} from "@/services/chat-contract";
import { mergeChatEvents, orderAndDedupeMessages } from "@/services/chat-state";

export const chatKeys = {
  root: ["chats"] as const,
  lists: ["chats", "list"] as const,
  detail: (chatId: string) => ["chats", "detail", chatId] as const,
  messages: (chatId: string) => ["chats", "messages", chatId] as const,
  eventCursor: (chatId: string) => ["chats", "event-cursor", chatId] as const,
};

type ChatListData = InfiniteData<ChatListPage, string | null>;
type ChatMessageData = InfiniteData<ChatMessagePage, number | null>;

function patchChatLists(client: QueryClient, details: ChatDetails): void {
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
      message,
      ...data.pages.flatMap((page) => page.items),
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
}

const catchups = new Map<string, CatchupEntry>();

async function invalidateChatSnapshot(
  client: QueryClient,
  chatId: string,
): Promise<void> {
  await Promise.all([
    client.invalidateQueries({ queryKey: chatKeys.messages(chatId) }),
    client.invalidateQueries({ queryKey: chatKeys.detail(chatId) }),
    client.invalidateQueries({ queryKey: chatKeys.lists }),
  ]);
}

/** Fetch and apply ordered canonical events; concurrent socket signals join one catch-up. */
export function catchUpChatEvents(
  client: QueryClient,
  chatId: string,
): Promise<void> {
  const current = catchups.get(chatId);
  if (current) {
    // A signal received during the current REST request must cause one more pass. Merely
    // joining the in-flight promise can lose an event that committed just after its read.
    current.requested = true;
    return current.promise;
  }

  const entry: CatchupEntry = { requested: true, promise: Promise.resolve() };
  entry.promise = (async () => {
    do {
      entry.requested = false;
      let after =
        client.getQueryData<number>(chatKeys.eventCursor(chatId)) ?? 0;
      for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
        const page = await getChatEvents(chatId, after);
        if (page.resyncRequired) {
          await invalidateChatSnapshot(client, chatId);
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
          client.setQueryData(
            chatKeys.eventCursor(chatId),
            page.latestEventSequence,
          );
          break;
        }
        if (pageNumber === 19) entry.requested = true;
      }
    } while (entry.requested);
    await client.invalidateQueries({ queryKey: chatKeys.lists });
  })().finally(() => {
    if (catchups.get(chatId) === entry) catchups.delete(chatId);
  });
  catchups.set(chatId, entry);
  return entry.promise;
}

export function seedChatEventCursor(
  client: QueryClient,
  chatId: string,
  sequence: number,
): void {
  if (client.getQueryData(chatKeys.eventCursor(chatId)) === undefined) {
    client.setQueryData(chatKeys.eventCursor(chatId), sequence);
  }
}

export function useChatsQuery(enabled = true) {
  return useInfiniteQuery({
    queryKey: chatKeys.lists,
    queryFn: ({ pageParam, signal }) => getChats(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    staleTime: 15_000,
  });
}

export function useChatQuery(chatId: string | undefined) {
  return useQuery({
    queryKey: chatKeys.detail(chatId ?? ""),
    queryFn: ({ signal }) => getChat(chatId!, signal),
    enabled: Boolean(chatId),
    staleTime: 15_000,
  });
}

export function useChatMessagesQuery(chatId: string | undefined) {
  return useInfiniteQuery({
    queryKey: chatKeys.messages(chatId ?? ""),
    queryFn: ({ pageParam, signal }) =>
      getChatMessages(chatId!, pageParam, 40, signal),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
    enabled: Boolean(chatId),
    staleTime: 10_000,
  });
}

export function useCreateDirectChatMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: createDirectChat,
    onSuccess: (chat) => {
      client.setQueryData(chatKeys.detail(chat.id), chat);
      patchChatLists(client, chat);
    },
  });
}

export function useCreateGroupChatMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: createGroupChat,
    onSuccess: (chat) => {
      client.setQueryData(chatKeys.detail(chat.id), chat);
      patchChatLists(client, chat);
    },
  });
}

export function useSendChatMessageMutation(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      id: string;
      body: string | null;
      replyToMessageId: string | null;
      attachmentIds: string[];
    }) => sendChatMessage(chatId, input),
    onSuccess: (message) => {
      patchCachedMessage(client, chatId, message);
      void client.invalidateQueries({ queryKey: chatKeys.lists });
    },
  });
}

export function useEditChatMessageMutation(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      messageId: string;
      body: string;
      expectedVersion: number;
    }) => editChatMessage(chatId, input.messageId, input),
    onSuccess: (message) => patchCachedMessage(client, chatId, message),
  });
}

export function useUnsendChatMessageMutation(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { messageId: string; expectedVersion: number }) =>
      unsendChatMessage(chatId, input.messageId, input.expectedVersion),
    onSuccess: (message) => patchCachedMessage(client, chatId, message),
  });
}

export function useMessageReactionMutation(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      messageId: string;
      reaction: ChatReaction | null;
    }) =>
      input.reaction
        ? setMessageReaction(chatId, input.messageId, input.reaction)
        : clearMessageReaction(chatId, input.messageId),
    onSuccess: (message) => patchCachedMessage(client, chatId, message),
  });
}

export function useMarkChatReadMutation(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (sequence: number) => markChatRead(chatId, sequence),
    onSuccess: (_result, sequence) => {
      client.setQueryData<ChatDetails>(chatKeys.detail(chatId), (details) =>
        details
          ? {
              ...details,
              lastReadMessageSequence: sequence,
              unreadCount: 0,
            }
          : details,
      );
      const details = client.getQueryData<ChatDetails>(chatKeys.detail(chatId));
      if (details) patchChatLists(client, details);
    },
  });
}

export function useSetChatMutedMutation(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (muted: boolean) => setChatMuted(chatId, muted),
    onSuccess: (details) => {
      client.setQueryData(chatKeys.detail(chatId), details);
      patchChatLists(client, details);
    },
  });
}

export function useUpdateChatMutation(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (title: string) => updateChat(chatId, title),
    onSuccess: (details) => {
      client.setQueryData(chatKeys.detail(chatId), details);
      patchChatLists(client, details);
    },
  });
}

export function useChatMembershipMutation(chatId: string) {
  const client = useQueryClient();
  const adopt = (details: ChatDetails) => {
    client.setQueryData(chatKeys.detail(chatId), details);
    patchChatLists(client, details);
  };
  return {
    add: useMutation({
      mutationFn: (ids: string[]) => addChatMembers(chatId, ids),
      onSuccess: adopt,
    }),
    remove: useMutation({
      mutationFn: (id: string) => removeChatMember(chatId, id),
      onSuccess: adopt,
    }),
    role: useMutation({
      mutationFn: (input: { memberId: string; role: "admin" | "member" }) =>
        setChatMemberRole(chatId, input.memberId, input.role),
      onSuccess: adopt,
    }),
    leave: useMutation({
      mutationFn: () => leaveChat(chatId),
      onSuccess: () => {
        client.removeQueries({ queryKey: chatKeys.detail(chatId) });
        client.removeQueries({ queryKey: chatKeys.messages(chatId) });
        void client.invalidateQueries({ queryKey: chatKeys.lists });
      },
    }),
  };
}

export function useSetChatBlockMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { userId: string; blocked: boolean }) =>
      setChatBlock(input.userId, input.blocked),
    onSuccess: () => void client.invalidateQueries({ queryKey: chatKeys.root }),
  });
}

export function useReportChatMessageMutation(chatId: string) {
  return useMutation({
    mutationFn: (input: {
      messageId: string;
      category: ChatReportCategory;
      details: string;
    }) => reportChatMessage(chatId, input.messageId, input),
  });
}

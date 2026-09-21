import {
  useInfiniteQuery,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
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
  type ChatMessagePage,
  type ChatReportCategory,
} from "@/services/chat-contract";
import {
  CHAT_CACHE_TIME,
  catchUpChatEvents as catchUpCachedChatEvents,
  chatKeys,
  patchCachedMessage,
  patchChatLists,
} from "@/services/chat-cache";
import type { MessageReactionInput } from "@/services/chat-reactions";

export {
  chatKeys,
  patchCachedMessage,
  seedChatEventCursor,
} from "@/services/chat-cache";

const CHAT_LIST_STALE_TIME = 15_000;
const CHAT_DETAIL_STALE_TIME = 15_000;
const CHAT_MESSAGE_STALE_TIME = 30_000;
const CHAT_INITIAL_PAGE_SIZE = 40;

export function catchUpChatEvents(
  client: QueryClient,
  chatId: string,
): Promise<void> {
  return catchUpCachedChatEvents(client, chatId, getChatEvents);
}

export function useChatsQuery(enabled = true) {
  return useInfiniteQuery({
    queryKey: chatKeys.lists,
    queryFn: ({ pageParam, signal }) => getChats(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    staleTime: CHAT_LIST_STALE_TIME,
    gcTime: CHAT_CACHE_TIME,
    refetchInterval: 30_000,
  });
}

export function useChatQuery(chatId: string | undefined) {
  return useQuery({
    queryKey: chatKeys.detail(chatId ?? ""),
    queryFn: ({ signal }) => getChat(chatId!, signal),
    enabled: Boolean(chatId),
    staleTime: CHAT_DETAIL_STALE_TIME,
    gcTime: CHAT_CACHE_TIME,
  });
}

export function useChatMessagesQuery(chatId: string | undefined) {
  return useInfiniteQuery({
    queryKey: chatKeys.messages(chatId ?? ""),
    queryFn: ({ pageParam, signal }) =>
      getChatMessages(chatId!, pageParam, CHAT_INITIAL_PAGE_SIZE, signal),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
    enabled: Boolean(chatId),
    staleTime: CHAT_MESSAGE_STALE_TIME,
    gcTime: CHAT_CACHE_TIME,
  });
}

/** Warm one room using the same keys and page shape as its mounted queries. */
export async function prefetchChatRoom(client: QueryClient, chatId: string): Promise<void> {
  await Promise.all([
    client.getQueryData(chatKeys.detail(chatId))
      ? Promise.resolve()
      : client.prefetchQuery({
          queryKey: chatKeys.detail(chatId),
          queryFn: ({ signal }) => getChat(chatId, signal),
          staleTime: CHAT_DETAIL_STALE_TIME,
          gcTime: CHAT_CACHE_TIME,
        }),
    client.getQueryData(chatKeys.messages(chatId))
      ? Promise.resolve()
      : client.prefetchInfiniteQuery({
          queryKey: chatKeys.messages(chatId),
          queryFn: ({ pageParam, signal }) =>
            getChatMessages(chatId, pageParam, CHAT_INITIAL_PAGE_SIZE, signal),
          initialPageParam: null as number | null,
          getNextPageParam: (page: ChatMessagePage) => page.nextBefore ?? undefined,
          staleTime: CHAT_MESSAGE_STALE_TIME,
          gcTime: CHAT_CACHE_TIME,
        }),
  ]);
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

export function usePendingMessageReactions(chatId: string) {
  return useMutationState({
    filters: { mutationKey: chatKeys.reactions(chatId), status: "pending" },
    select: (mutation) => mutation.state.variables as MessageReactionInput,
  });
}

export function useMessageReactionMutation(chatId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationKey: chatKeys.reactions(chatId),
    // Queue rapid taps in their original order. Pending variables keep the newest
    // choice visible without rolling back newer messages or another member's reactions.
    scope: { id: `chat-reactions:${chatId}` },
    mutationFn: (input: MessageReactionInput) =>
      input.reaction
        ? setMessageReaction(chatId, input.messageId, input.reaction)
        : clearMessageReaction(chatId, input.messageId),
    onMutate: () =>
      client.cancelQueries({ queryKey: chatKeys.messages(chatId) }),
    onSuccess: (message) => patchCachedMessage(client, chatId, message),
    // Keep the optimistic overlay until an older in-flight catch-up has drained too.
    onSettled: () => catchUpChatEvents(client, chatId).catch(() => undefined),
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

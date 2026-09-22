import Ionicons from "@expo/vector-icons/Ionicons";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import * as Crypto from "expo-crypto";
import { router, Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ScrollViewProps,
} from "react-native";
import {
  KeyboardChatScrollView,
  KeyboardGestureArea,
  KeyboardStickyView,
} from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  CHAT_COMPOSER_INPUT_ID,
  ChatComposer,
} from "@/components/chat-composer";
import { AuthorAvatar } from "@/components/authenticated-avatar";
import {
  ChatMessageBubble,
  PendingMessageBubble,
} from "@/components/chat-message-bubble";
import {
  ChatMessageActions,
  type MessageAnchor,
} from "@/components/chat-message-actions";
import {
  BottomSheet,
  Button,
  ErrorState,
  Field,
  Skeleton,
} from "@/components/ui";
import { colors, layout, radii, spacing, type } from "@/constants/theme";
import {
  catchUpChatEvents,
  chatKeys,
  seedChatEventCursor,
  useChatMessagesQuery,
  useChatQuery,
  useEditChatMessageMutation,
  useMarkChatReadMutation,
  useMessageReactionMutation,
  usePendingMessageReactions,
  useReportChatMessageMutation,
  useSendChatMessageMutation,
  useUnsendChatMessageMutation,
} from "@/hooks/use-chats";
import { useSaveChatMedia } from "@/hooks/use-save-chat-media";
import { useTranslation } from "@/i18n/use-translation";
import type { TranslationKey } from "@/i18n";
import {
  CHAT_REPORT_CATEGORIES,
  type ChatListPage,
  type ChatMessage,
  type ChatMessagePreview,
  type ChatReaction,
  type ChatReportCategory,
} from "@/services/chat-contract";
import { uploadChatAttachment } from "@/services/chat-api";
import {
  cleanupChatDraft,
  createVoiceDraft,
  pickChatFile,
  pickChatPhoto,
  pickChatPhotosOrVideo,
  recordChatVideo,
  type ChatAttachmentDraft,
} from "@/services/chat-media";
import { validateChatAttachmentSet } from "@/services/chat-media-policy";
import { overlayPendingReactions } from "@/services/chat-reactions";
import {
  connectChatRealtime,
  type ChatRealtimeConnection,
} from "@/services/chat-realtime";
import {
  createPendingMessage,
  markPendingFailed,
  markPendingRetry,
  orderAndDedupeMessages,
  reconcilePendingMessages,
  shouldAdvanceReadReceipt,
  type PendingChatMessage,
  type RealtimePhase,
} from "@/services/chat-state";
import { useAuthStore } from "@/stores/auth-store";

type MessageRow =
  | { kind: "message"; message: ChatMessage }
  | { kind: "pending"; message: PendingChatMessage };

const MESSAGE_CHUNK_GAP_MS = 5 * 60_000;

function isSameMessageChunk(
  row: MessageRow,
  newerRow: MessageRow | undefined,
  viewerId: string,
): boolean {
  if (!newerRow) return false;
  const senderId =
    row.kind === "message" ? row.message.sender.id : viewerId;
  const newerSenderId =
    newerRow.kind === "message" ? newerRow.message.sender.id : viewerId;
  if (senderId !== newerSenderId) return false;
  const gap =
    Date.parse(newerRow.message.createdAt) - Date.parse(row.message.createdAt);
  return Number.isFinite(gap) && gap >= 0 && gap <= MESSAGE_CHUNK_GAP_MS;
}

const REPORT_LABEL: Record<ChatReportCategory, TranslationKey> = {
  spam: "Spam",
  harassment: "Harassment",
  hate_speech: "Hate speech",
  threats: "Threats",
  sexual_content: "Sexual content",
  other: "Other",
};

function previewOf(message: ChatMessage): ChatMessagePreview {
  return {
    id: message.id,
    sender: message.sender,
    body: message.body,
    isUnsent: message.unsentAt !== null,
    attachments: message.attachments.map(({ kind, fileName }) => ({
      kind,
      fileName,
    })),
  };
}

export default function ChatRoomScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const chatId = Array.isArray(params.id) ? params.id[0] : params.id;
  const { t } = useTranslation();
  const { saveMedia } = useSaveChatMedia();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((state) => state.user);
  const isFocused = useIsFocused();
  const client = useQueryClient();
  const detailsQuery = useChatQuery(chatId);
  // Message pages carry their own safe event watermark, so these reads can run together.
  const messagesQuery = useChatMessagesQuery(chatId);
  const sendMutation = useSendChatMessageMutation(chatId ?? "");
  const editMutation = useEditChatMessageMutation(chatId ?? "");
  const unsendMutation = useUnsendChatMessageMutation(chatId ?? "");
  const reactionMutation = useMessageReactionMutation(chatId ?? "");
  const pendingReactions = usePendingMessageReactions(chatId ?? "");
  const readMutation = useMarkChatReadMutation(chatId ?? "");
  const reportMutation = useReportChatMessageMutation(chatId ?? "");
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessagePreview | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachmentDraft[]>([]);
  const [pending, setPending] = useState<PendingChatMessage[]>([]);
  const [actionMessage, setActionMessage] = useState<ChatMessage | null>(null);
  const [actionAnchor, setActionAnchor] = useState<MessageAnchor | null>(null);
  const [reportMessage, setReportMessage] = useState<ChatMessage | null>(null);
  const [reportCategory, setReportCategory] =
    useState<ChatReportCategory>("spam");
  const [reportDetails, setReportDetails] = useState("");
  const [phase, setPhase] = useState<RealtimePhase>("idle");
  const [atLatest, setAtLatest] = useState(true);
  const [typingUsers, setTypingUsers] = useState<Map<string, string>>(
    () => new Map(),
  );
  const connection = useRef<ChatRealtimeConnection | null>(null);
  const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const stopTypingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReadRequest = useRef(0);
  const mounted = useRef(true);
  const attachmentDrafts = useRef<ChatAttachmentDraft[]>([]);
  const pendingMessages = useRef<PendingChatMessage[]>([]);
  const screenRef = useRef<View>(null);
  const listRef = useRef<FlatList<MessageRow>>(null);

  useEffect(() => {
    attachmentDrafts.current = attachments;
  }, [attachments]);

  useEffect(() => {
    pendingMessages.current = pending;
  }, [pending]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      attachmentDrafts.current.forEach(cleanupChatDraft);
      pendingMessages.current
        .filter((message) => message.status === "failed")
        .forEach((message) => message.attachments.forEach(cleanupChatDraft));
    };
  }, []);

  const messages = useMemo(
    () =>
      overlayPendingReactions(
        orderAndDedupeMessages(
          messagesQuery.data?.pages.flatMap((page) => page.items) ?? [],
        ),
        pendingReactions,
      ),
    [messagesQuery.data, pendingReactions],
  );
  const rows = useMemo<MessageRow[]>(
    () => [
      ...[...pending]
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .map((message) => ({ kind: "pending", message }) as const),
      ...messages.map((message) => ({ kind: "message", message }) as const),
    ],
    [messages, pending],
  );
  const details = detailsQuery.data;
  const listedChat = client
    .getQueryData<InfiniteData<ChatListPage, string | null>>(chatKeys.lists)
    ?.pages.flatMap((page) => page.items)
    .find((chat) => chat.id === chatId);
  const snapshotChatId = details && messagesQuery.data ? details.id : null;
  const realtimeChatId = details?.directInteractionsBlocked
    ? null
    : snapshotChatId;

  useEffect(() => {
    setPending((current) => {
      const next = reconcilePendingMessages(current, messages);
      const remaining = new Set(next.map((message) => message.id));
      for (const message of current) {
        if (!remaining.has(message.id))
          message.attachments.forEach(cleanupChatDraft);
      }
      return next;
    });
  }, [messages]);

  useEffect(() => {
    if (!chatId || !details || !messagesQuery.data) return;
    seedChatEventCursor(client, chatId, messagesQuery.data.pages[0]?.latestEventSequence ?? 0);
  }, [chatId, client, details, messagesQuery.data]);

  useEffect(() => {
    if (!isFocused || !chatId || !user || realtimeChatId !== chatId) return;
    const activeTypingTimers = typingTimers.current;
    const expireTyping = (userId: string) => {
      const existing = activeTypingTimers.get(userId);
      if (existing) clearTimeout(existing);
      activeTypingTimers.delete(userId);
      setTypingUsers((current) => {
        if (!current.has(userId)) return current;
        const next = new Map(current);
        next.delete(userId);
        return next;
      });
    };
    connection.current = connectChatRealtime({
      chatId,
      onEventAvailable: () => {
        void catchUpChatEvents(client, chatId).catch(() => undefined);
      },
      onPhase: setPhase,
      onTyping: (userId, isTyping, displayName) => {
        if (userId === user.id) return;
        if (!isTyping) return expireTyping(userId);
        setTypingUsers((current) =>
          new Map(current).set(userId, displayName ?? t("Member")),
        );
        const existing = activeTypingTimers.get(userId);
        if (existing) clearTimeout(existing);
        activeTypingTimers.set(
          userId,
          setTimeout(() => expireTyping(userId), 5_000),
        );
      },
    });
    void catchUpChatEvents(client, chatId).catch(() => undefined);
    return () => {
      if (stopTypingTimer.current) clearTimeout(stopTypingTimer.current);
      connection.current?.sendTyping(false);
      connection.current?.disconnect();
      connection.current = null;
      for (const timer of activeTypingTimers.values()) clearTimeout(timer);
      activeTypingTimers.clear();
      setTypingUsers(new Map());
    };
  }, [chatId, client, isFocused, realtimeChatId, t, user]);

  useEffect(() => {
    lastReadRequest.current = 0;
  }, [chatId]);

  const latestSequence = messages[0]?.messageSequence ?? 0;
  useEffect(() => {
    if (
      !details ||
      !latestSequence ||
      readMutation.isPending ||
      !atLatest ||
      !isFocused
    )
      return;
    if (
      !shouldAdvanceReadReceipt(details.lastReadMessageSequence, latestSequence)
    )
      return;
    if (lastReadRequest.current >= latestSequence) return;
    const timer = setTimeout(() => {
      lastReadRequest.current = latestSequence;
      readMutation.mutate(latestSequence, {
        onError: () => {
          lastReadRequest.current = details.lastReadMessageSequence;
        },
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [atLatest, details, isFocused, latestSequence, readMutation]);

  const onDraftChange = (value: string) => {
    setDraft(value);
    connection.current?.sendTyping(Boolean(value.trim()));
    if (stopTypingTimer.current) clearTimeout(stopTypingTimer.current);
    stopTypingTimer.current = setTimeout(
      () => connection.current?.sendTyping(false),
      2_500,
    );
  };

  const stopComposing = (cleanupAttachments = true) => {
    if (cleanupAttachments) attachments.forEach(cleanupChatDraft);
    setAttachments([]);
    setReplyTo(null);
    setEditing(null);
    setDraft("");
    connection.current?.sendTyping(false);
  };

  const transmit = async (message: PendingChatMessage) => {
    setPending((current) =>
      current.map((item) =>
        item.id === message.id ? markPendingRetry(item) : item,
      ),
    );
    try {
      for (const attachment of message.attachments) {
        await uploadChatAttachment(message.chatId, message.id, attachment);
      }
      await sendMutation.mutateAsync({
        id: message.id,
        body: message.body,
        replyToMessageId: message.replyTo?.id ?? null,
        attachmentIds: message.attachments.map((attachment) => attachment.id),
      });
      message.attachments.forEach(cleanupChatDraft);
      if (mounted.current)
        setPending((current) =>
          current.filter((item) => item.id !== message.id),
        );
    } catch (error) {
      if (!mounted.current) {
        message.attachments.forEach(cleanupChatDraft);
        return;
      }
      setPending((current) =>
        current.map((item) =>
          item.id === message.id ? markPendingFailed(item, error) : item,
        ),
      );
    }
  };

  const submit = async () => {
    const body = draft.trim() || null;
    if ((!body && attachments.length === 0) || !chatId) return;
    if (editing) {
      if (!body) return;
      try {
        await editMutation.mutateAsync({
          messageId: editing.id,
          body,
          expectedVersion: editing.version,
        });
        stopComposing();
      } catch (error) {
        Alert.alert(
          t("Could not edit message"),
          error instanceof Error ? error.message : t("Please try again."),
        );
      }
      return;
    }
    const optimistic = createPendingMessage({
      id: Crypto.randomUUID(),
      chatId,
      body,
      attachments,
      replyTo,
    });
    setPending((current) => [optimistic, ...current]);
    stopComposing(false);
    await transmit(optimistic);
  };

  const addAttachments = async (selected: ChatAttachmentDraft[]) => {
    if (!selected.length) return;
    const combined = [...attachments, ...selected];
    try {
      validateChatAttachmentSet(combined);
    } catch (error) {
      selected.forEach(cleanupChatDraft);
      throw error;
    }
    setAttachments(combined);
  };

  const removeAttachment = (attachmentId: string) => {
    setAttachments((current) => {
      const removed = current.find((item) => item.id === attachmentId);
      if (removed) cleanupChatDraft(removed);
      return current.filter((item) => item.id !== attachmentId);
    });
  };

  const react = useCallback(
    async (message: ChatMessage, reaction: ChatReaction | null) => {
      setActionMessage(null);
      setActionAnchor(null);
      try {
        await reactionMutation.mutateAsync({ messageId: message.id, reaction });
      } catch (error) {
        Alert.alert(
          t("Could not save your reaction"),
          error instanceof Error ? error.message : t("Please try again."),
        );
      }
    },
    [reactionMutation, t],
  );

  const confirmUnsend = (message: ChatMessage) => {
    setActionMessage(null);
    setActionAnchor(null);
    Alert.alert(
      t("Unsend message?"),
      t("This removes the message for everyone in the chat."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Unsend"),
          style: "destructive",
          onPress: () => {
            void unsendMutation
              .mutateAsync({
                messageId: message.id,
                expectedVersion: message.version,
              })
              .catch((error) => {
                Alert.alert(
                  t("Could not unsend message"),
                  error instanceof Error
                    ? error.message
                    : t("Please try again."),
                );
              });
          },
        },
      ],
    );
  };

  const beginEdit = (message: ChatMessage) => {
    setActionMessage(null);
    setActionAnchor(null);
    setReplyTo(null);
    attachments.forEach(cleanupChatDraft);
    setAttachments([]);
    setEditing(message);
    setDraft(message.body ?? "");
  };

  const beginReply = (message: ChatMessage) => {
    setActionMessage(null);
    setActionAnchor(null);
    setEditing(null);
    setReplyTo(previewOf(message));
  };

  const beginReport = (message: ChatMessage) => {
    setActionMessage(null);
    setActionAnchor(null);
    setReportMessage(message);
    setReportCategory("spam");
    setReportDetails("");
  };

  const openMessageActions = (
    message: ChatMessage,
    anchor: MessageAnchor,
  ) => {
    const showActions = (screenX = 0, screenY = 0) => {
      setActionAnchor({
        ...anchor,
        x: anchor.x - screenX,
        y: anchor.y - screenY,
      });
      setActionMessage(message);
    };
    if (!screenRef.current) {
      showActions();
      return;
    }
    screenRef.current.measureInWindow((x, y) => showActions(x, y));
  };

  const closeMessageActions = () => {
    setActionMessage(null);
    setActionAnchor(null);
  };

  const submitReport = async () => {
    if (!reportMessage) return;
    try {
      await reportMutation.mutateAsync({
        messageId: reportMessage.id,
        category: reportCategory,
        details: reportDetails,
      });
      setReportMessage(null);
      Alert.alert(
        t("Report sent"),
        t("An administrator will review this message."),
      );
    } catch (error) {
      Alert.alert(
        t("Could not send report"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    }
  };

  const typingNames = [...typingUsers.values()];
  const lastOwnMessageId = pending.length
    ? null
    : (messages.find((message) => message.sender.id === user?.id)?.id ?? null);
  const displayChat = details ?? listedChat;
  const title =
    displayChat?.kind === "community"
      ? t("Community chat")
      : (displayChat?.title ?? t("Chat"));
  const headerPeer =
    displayChat?.kind === "direct"
      ? displayChat.members.find((member) => member.id !== user?.id)
      : undefined;
  const interactionsBlocked =
    details?.kind === "direct" && details.directInteractionsBlocked;
  const actionWithinAuthorWindow = Boolean(
    actionMessage &&
    Date.now() - Date.parse(actionMessage.createdAt) <= 15 * 60_000,
  );
  const actionSavableMedia = actionMessage?.unsentAt
    ? []
    : (actionMessage?.attachments.filter(
        (attachment) =>
          attachment.kind === "image" || attachment.kind === "video",
      ) ?? []);
  const actionDownloadLabel = actionSavableMedia.length
    ? actionSavableMedia.length > 1
      ? t("Save all photos")
      : actionSavableMedia[0]!.kind === "video"
        ? t("Save video")
        : t("Save photo")
    : null;
  const renderChatScroll = useCallback(
    (props: ScrollViewProps) => (
      <KeyboardChatScrollView
        {...props}
        inverted
        keyboardLiftBehavior="whenAtEnd"
        offset={insets.bottom}
      />
    ),
    [insets.bottom],
  );

  if (!chatId || !user) return null;
  if (
    (detailsQuery.isError && !details) ||
    (messagesQuery.isError && !messagesQuery.data) ||
    (detailsQuery.error && "status" in detailsQuery.error && detailsQuery.error.status === 404) ||
    (messagesQuery.error && "status" in messagesQuery.error && messagesQuery.error.status === 404)
  ) {
    const error = detailsQuery.error ?? messagesQuery.error;
    return (
      <ErrorState
        body={error?.message ?? t("Could not load chat")}
        onRetry={() => {
          void Promise.all([detailsQuery.refetch(), messagesQuery.refetch()]);
        }}
      />
    );
  }
  if (!details || messagesQuery.isPending)
    return (
      <View style={styles.flex}>
        <Stack.Screen
          options={{
            title,
            headerTitle: headerPeer
              ? () => (
                  <View style={styles.headerIdentity}>
                    <AuthorAvatar author={headerPeer} size={32} />
                    <Text numberOfLines={1} style={styles.headerIdentityName}>
                      {headerPeer.name}
                    </Text>
                  </View>
                )
              : undefined,
          }}
        />
        <View
          accessibilityLabel={t("Loading messages")}
          accessibilityRole="progressbar"
          style={styles.skeletonRoom}
        >
          <View style={styles.skeletonHistory}>
            <View style={styles.skeletonIncomingRow}>
              <Skeleton height={32} radius={16} width={32} />
              <View style={styles.skeletonIncomingBubble}>
                <Skeleton height={12} width="76%" />
                <Skeleton height={12} width="91%" />
                <Skeleton height={12} width="48%" />
              </View>
            </View>
            <View style={styles.skeletonOutgoingRow}>
              <View style={styles.skeletonOutgoingBubble}>
                <Skeleton height={12} style={styles.skeletonOutgoingLine} width="83%" />
                <Skeleton height={12} style={styles.skeletonOutgoingLine} width="57%" />
              </View>
            </View>
            <View style={styles.skeletonIncomingRow}>
              <Skeleton height={32} radius={16} width={32} />
              <View style={styles.skeletonIncomingBubble}>
                <Skeleton height={12} width="62%" />
              </View>
            </View>
            <View style={styles.skeletonOutgoingRow}>
              <View style={styles.skeletonOutgoingBubble}>
                <Skeleton height={12} style={styles.skeletonOutgoingLine} width="91%" />
                <Skeleton height={12} style={styles.skeletonOutgoingLine} width="74%" />
              </View>
            </View>
            <View style={styles.skeletonIncomingRow}>
              <Skeleton height={32} radius={16} width={32} />
              <View style={styles.skeletonIncomingBubble}>
                <Skeleton height={12} width="72%" />
                <Skeleton height={12} width="41%" />
              </View>
            </View>
          </View>
          <View style={[styles.skeletonComposer, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
            <Skeleton height={34} radius={17} width={34} />
            <Skeleton height={42} radius={radii.pill} style={styles.skeletonComposerInput} />
            <Skeleton height={34} radius={17} width={34} />
          </View>
        </View>
      </View>
    );

  return (
    <View collapsable={false} ref={screenRef} style={styles.flex}>
      <Stack.Screen
        options={{
          title,
          headerTitle: headerPeer
            ? () => (
                <View style={styles.headerIdentity}>
                  <AuthorAvatar author={headerPeer} size={32} />
                  <Text numberOfLines={1} style={styles.headerIdentityName}>
                    {headerPeer.name}
                  </Text>
                </View>
              )
            : undefined,
          headerRight: () => (
            <Pressable
              accessibilityLabel={t("Chat info")}
              accessibilityRole="button"
              hitSlop={10}
              onPress={() =>
                router.push({
                  pathname: "/chat/[id]/info",
                  params: { id: chatId },
                })
              }
              style={({ pressed }) => pressed && styles.pressed}
            >
              <Ionicons
                color={colors.primaryDark}
                name="information-circle-outline"
                size={25}
              />
            </Pressable>
          ),
        }}
      />
      {phase === "waiting" ? (
        <View style={styles.connection}>
          <ActivityIndicator color={colors.warning} size="small" />
          <Text style={styles.connectionText}>{t("Reconnecting…")}</Text>
        </View>
      ) : null}
      <KeyboardGestureArea
        interpolator="ios"
        style={styles.flex}
        textInputNativeID={CHAT_COMPOSER_INPUT_ID}
      >
        <FlatList
          contentContainerStyle={[
            styles.messages,
            !rows.length && styles.emptyMessages,
          ]}
          data={rows}
          inverted
          keyExtractor={(row) => `${row.kind}:${row.message.id}`}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons
                  color={colors.primary}
                  name="chatbubble-ellipses-outline"
                  size={30}
                />
              </View>
              <Text style={styles.emptyTitle}>
                {t("Start the conversation")}
              </Text>
              <Text style={styles.emptyBody}>
                {t("Messages sent here are visible to everyone in this chat.")}
              </Text>
            </View>
          }
          ListFooterComponent={
            messagesQuery.isFetchingNextPage ? (
              <ActivityIndicator
                color={colors.primary}
                style={styles.historyLoader}
              />
            ) : messagesQuery.isFetchNextPageError ? (
              <Pressable
                onPress={() => void messagesQuery.fetchNextPage()}
                style={styles.historyRetry}
              >
                <Text style={styles.historyRetryText}>
                  {t("Could not load older messages. Tap to retry.")}
                </Text>
              </Pressable>
            ) : null
          }
          ListHeaderComponent={
            typingNames.length ? (
              <View style={styles.typing}>
                <View style={styles.typingBubble}>
                  <Text style={styles.typingDots}>•••</Text>
                </View>
                <Text numberOfLines={1} style={styles.typingText}>
                  {typingNames.length === 1
                    ? t("%{name} is typing…", { name: typingNames[0]! })
                    : t("%{count} people are typing…", {
                        count: typingNames.length,
                      })}
                </Text>
              </View>
            ) : null
          }
          onEndReached={() => {
            if (messagesQuery.hasNextPage && !messagesQuery.isFetchingNextPage)
              void messagesQuery.fetchNextPage();
          }}
          onEndReachedThreshold={0.35}
          onScroll={(event) => {
            const offset = event.nativeEvent.contentOffset.y;
            setAtLatest(offset <= 80);
          }}
          ref={listRef}
          renderItem={({ index, item }) =>
            item.kind === "pending" ? (
              <PendingMessageBubble
                message={item.message}
                onRetry={(message) => void transmit(message)}
                showTimestamp={!isSameMessageChunk(item, rows[index - 1], user.id)}
              />
            ) : (
              <ChatMessageBubble
                lastOwnMessage={item.message.id === lastOwnMessageId}
                message={item.message}
                onLongPress={openMessageActions}
                onReaction={(message, selected) =>
                  void react(message, selected)
                }
                reactionsDisabled={interactionsBlocked}
                showSender={details.kind !== "direct"}
                showTimestamp={!isSameMessageChunk(item, rows[index - 1], user.id)}
                viewerId={user.id}
              />
            )
          }
          renderScrollComponent={renderChatScroll}
          scrollEventThrottle={16}
        />
        {details.kind === "direct" && details.directInteractionsBlocked ? (
          <View style={styles.blockedNotice}>
            <Ionicons color={colors.danger} name="ban-outline" size={17} />
            <Text style={styles.blockedNoticeText}>
              {details.viewerHasBlockedPeer
                ? t("Unblock this member in Chat info to send messages again.")
                : t("Messaging is unavailable in this private chat.")}
            </Text>
          </View>
        ) : null}
        <KeyboardStickyView offset={{ opened: insets.bottom }}>
          <ChatComposer
            attachments={attachments}
            disabled={editMutation.isPending || interactionsBlocked}
            editing={editing}
            onCancelContext={stopComposing}
            onChange={onDraftChange}
            onPickFile={async () => {
              const selected = await pickChatFile();
              if (selected) await addAttachments([selected]);
            }}
            onPickLibrary={async () => {
              const selected = await pickChatPhotosOrVideo(
                Math.max(1, 4 - attachments.length),
              );
              await addAttachments(selected);
            }}
            onRecordVideo={async () => {
              const selected = await recordChatVideo();
              if (selected) await addAttachments([selected]);
            }}
            onRemoveAttachment={removeAttachment}
            onSend={() => void submit()}
            onTakePhoto={async () => {
              const selected = await pickChatPhoto("camera");
              if (selected) await addAttachments([selected]);
            }}
            onVoiceRecorded={async (uri, durationMs) => {
              await addAttachments([await createVoiceDraft(uri, durationMs)]);
            }}
            replyTo={replyTo}
            value={draft}
          />
        </KeyboardStickyView>
      </KeyboardGestureArea>

      {actionMessage && actionAnchor ? (
        <ChatMessageActions
          anchor={actionAnchor}
          canEdit={Boolean(
            actionMessage.sender.id === user.id &&
              !actionMessage.unsentAt &&
              actionWithinAuthorWindow &&
              !interactionsBlocked &&
              actionMessage.body,
          )}
          canReact={!actionMessage.unsentAt && !interactionsBlocked}
          canReply={!actionMessage.unsentAt && !interactionsBlocked}
          canReport={actionMessage.sender.id !== user.id}
          canUnsend={Boolean(
            actionMessage.sender.id === user.id &&
              !actionMessage.unsentAt &&
              actionWithinAuthorWindow,
          )}
          downloadLabel={actionDownloadLabel}
          onDismiss={closeMessageActions}
          onDownload={() => {
            const media = actionSavableMedia;
            closeMessageActions();
            void saveMedia(chatId, media);
          }}
          onEdit={() => beginEdit(actionMessage)}
          onReact={(reaction) => void react(actionMessage, reaction)}
          onReply={() => beginReply(actionMessage)}
          onReport={() => beginReport(actionMessage)}
          onUnsend={() => confirmUnsend(actionMessage)}
          reactionPending={reactionMutation.isPending}
          viewerReaction={actionMessage.viewerReaction}
        />
      ) : null}

      <BottomSheet
        onClose={() => setReportMessage(null)}
        subtitle={t("Choose the reason that best describes the problem.")}
        title={t("Report message")}
        visible={reportMessage !== null}
      >
        <View style={styles.reportCategories}>
          {CHAT_REPORT_CATEGORIES.map((category) => (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: reportCategory === category }}
              key={category}
              onPress={() => setReportCategory(category)}
              style={({ pressed }) => [
                styles.reportCategory,
                reportCategory === category && styles.reportCategorySelected,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={
                  reportCategory === category ? colors.primary : colors.faint
                }
                name={
                  reportCategory === category
                    ? "radio-button-on"
                    : "radio-button-off"
                }
                size={19}
              />
              <Text style={styles.reportCategoryText}>
                {t(REPORT_LABEL[category])}
              </Text>
            </Pressable>
          ))}
        </View>
        <Field
          label={t("Additional details (optional)")}
          maxLength={2_000}
          multiline
          onChangeText={setReportDetails}
          placeholder={t("Tell the moderators what happened")}
          showCount
          value={reportDetails}
        />
        <Button
          busy={reportMutation.isPending}
          icon="flag-outline"
          onPress={() => void submitReport()}
          title={t("Send report")}
          variant="danger"
        />
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  headerIdentity: {
    maxWidth: 220,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  headerIdentityName: {
    flexShrink: 1,
    ...type.bodyStrong,
    color: colors.ink,
    fontWeight: "700",
  },
  skeletonRoom: { flex: 1 },
  skeletonHistory: {
    flex: 1,
    alignSelf: "center",
    width: "100%",
    maxWidth: layout.maxWidth,
    justifyContent: "flex-end",
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    overflow: "hidden",
  },
  skeletonIncomingRow: {
    alignSelf: "flex-start",
    width: "76%",
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
  },
  skeletonOutgoingRow: { alignSelf: "flex-end", width: "63%" },
  skeletonIncomingBubble: {
    flex: 1,
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
  },
  skeletonOutgoingBubble: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.primaryFaint,
  },
  skeletonOutgoingLine: { backgroundColor: colors.primarySoft },
  skeletonComposer: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSoft,
    backgroundColor: colors.surface,
  },
  skeletonComposerInput: { flex: 1 },
  connection: {
    minHeight: 32,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.warningSoft,
    paddingHorizontal: spacing.md,
  },
  connectionText: { ...type.caption, color: colors.warning, fontWeight: "700" },
  messages: {
    width: "100%",
    maxWidth: layout.maxWidth,
    alignSelf: "center",
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  emptyMessages: { flexGrow: 1, justifyContent: "center" },
  empty: { alignItems: "center", gap: spacing.sm, padding: spacing.xl },
  emptyIcon: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primaryFaint,
  },
  emptyTitle: { ...type.heading, color: colors.ink, textAlign: "center" },
  emptyBody: {
    ...type.body,
    color: colors.muted,
    textAlign: "center",
    maxWidth: 310,
  },
  historyLoader: { paddingVertical: spacing.xl },
  historyRetry: { padding: spacing.lg },
  historyRetryText: {
    ...type.caption,
    color: colors.danger,
    textAlign: "center",
  },
  blockedNotice: {
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: spacing.md,
  },
  blockedNoticeText: {
    flexShrink: 1,
    ...type.caption,
    color: colors.danger,
    fontWeight: "700",
  },
  typing: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  typingBubble: {
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  typingDots: { ...type.bodyStrong, color: colors.faint, letterSpacing: 2 },
  typingText: { flex: 1, ...type.caption, color: colors.muted },
  pressed: { opacity: 0.72 },
  reportCategories: { gap: spacing.xs, marginBottom: spacing.md },
  reportCategory: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
  },
  reportCategorySelected: { backgroundColor: colors.primaryFaint },
  reportCategoryText: { ...type.body, color: colors.ink },
});

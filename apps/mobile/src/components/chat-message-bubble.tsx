import Ionicons from "@expo/vector-icons/Ionicons";
import { useRef } from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from "react-native";

import { AuthorAvatar } from "@/components/authenticated-avatar";
import { ChatAttachments } from "@/components/chat-attachments";
import {
  CHAT_IMAGE_FRAME_WIDTH,
  CHAT_IMAGE_GRID_CELL_SIZE,
  chatImageGridFrameHeight,
  chatMediaFrameSize,
} from "@/components/chat-image-layout";
import type { MessageAnchor } from "@/components/chat-message-actions";
import { colors, radii, spacing, type } from "@/constants/theme";
import type { TranslationKey } from "@/i18n";
import { useTranslation } from "@/i18n/use-translation";
import type { ChatMessage, ChatReaction } from "@/services/chat-contract";
import type { PendingChatMessage } from "@/services/chat-state";
import { clockTime } from "@/utils/format";

export const CHAT_REACTION_EMOJI: Record<ChatReaction, string> = {
  like: "👍",
  love: "❤️",
  laugh: "😂",
  wow: "😮",
  sad: "😢",
  angry: "😠",
};

export const CHAT_REACTION_LABEL: Record<ChatReaction, TranslationKey> = {
  like: "Like",
  love: "Love",
  laugh: "Laugh",
  wow: "Wow",
  sad: "Sad",
  angry: "Angry",
};

const DOUBLE_TAP_MS = 260;

function attachmentLabel(
  attachment: { kind: "image" | "video" | "voice" | "file"; fileName: string },
  t: ReturnType<typeof useTranslation>["t"],
): string {
  if (attachment.kind === "image") return t("Photo");
  if (attachment.kind === "video") return t("Video");
  if (attachment.kind === "voice") return t("Voice message");
  return attachment.fileName;
}

export function ChatMessageBubble({
  message,
  viewerId,
  showSender,
  showTimestamp,
  lastOwnMessage,
  reactionsDisabled = false,
  onLongPress,
  onReaction,
}: {
  message: ChatMessage;
  viewerId: string;
  showSender: boolean;
  showTimestamp: boolean;
  lastOwnMessage: boolean;
  reactionsDisabled?: boolean;
  onLongPress: (message: ChatMessage, anchor: MessageAnchor) => void;
  onReaction: (message: ChatMessage, reaction: ChatReaction | null) => void;
}) {
  const { language, t } = useTranslation();
  const own = message.sender.id === viewerId;
  const unsent = message.unsentAt !== null;
  const seenCount = message.seenByUserIds.filter(
    (id) => id !== viewerId,
  ).length;
  const edited = !unsent && message.updatedAt !== message.createdAt;
  const visualMediaMessage =
    !unsent &&
    message.attachments.length > 0 &&
    message.attachments.every(
      (attachment) =>
        attachment.kind === "image" || attachment.kind === "video",
    );
  const bubbleRef = useRef<View>(null);
  const lastTap = useRef(0);
  const longPressTriggered = useRef(false);
  const accessibleContent = unsent
    ? t("Message unsent")
    : message.body ??
      (message.attachments[0]
        ? attachmentLabel(message.attachments[0], t)
        : t("Message"));

  const openActions = (event: GestureResponderEvent) => {
    longPressTriggered.current = true;
    lastTap.current = 0;
    const { pageX, pageY } = event.nativeEvent;
    const fallback: MessageAnchor = {
      x: Math.max(spacing.sm, pageX - 80),
      y: Math.max(spacing.sm, pageY - 30),
      width: 160,
      height: 60,
    };
    if (!bubbleRef.current) return onLongPress(message, fallback);
    bubbleRef.current.measureInWindow((x, y, width, height) => {
      onLongPress(
        message,
        width > 0 && height > 0 ? { x, y, width, height } : fallback,
      );
    });
  };

  const handleTap = () => {
    if (longPressTriggered.current) {
      longPressTriggered.current = false;
      return;
    }
    const now = Date.now();
    if (now - lastTap.current >= DOUBLE_TAP_MS) {
      lastTap.current = now;
      return;
    }
    lastTap.current = 0;
    if (!reactionsDisabled && !unsent && message.viewerReaction !== "like") {
      onReaction(message, "like");
    }
  };

  return (
    <View style={[styles.messageRow, own && styles.ownRow]}>
      {!own && showSender ? (
        <View style={styles.avatarColumn}>
          <AuthorAvatar author={message.sender} size={30} />
        </View>
      ) : null}
      <View style={[styles.messageColumn, own && styles.ownColumn]}>
        {!own && showSender ? (
          <Text numberOfLines={1} style={styles.sender}>
            {message.sender.name}
          </Text>
        ) : null}
        <Pressable
          accessibilityHint={`${t("Hold for message actions")}. ${t("Double tap to react")}`}
          accessibilityLabel={accessibleContent}
          accessibilityRole="button"
          delayLongPress={300}
          onLongPress={openActions}
          onPress={handleTap}
          onPressIn={() => {
            longPressTriggered.current = false;
          }}
          ref={bubbleRef}
          style={({ pressed }) => [
            styles.bubble,
            own ? styles.ownBubble : styles.otherBubble,
            visualMediaMessage && styles.mediaMessageBubble,
            pressed && styles.pressed,
          ]}
        >
          {message.replyTo ? (
            <View
              style={[
                styles.reply,
                own && styles.ownReply,
                visualMediaMessage && styles.mediaReply,
                visualMediaMessage &&
                  (own ? styles.ownMediaSurface : styles.otherMediaSurface),
              ]}
            >
              <Text
                numberOfLines={1}
                style={[styles.replyName, own && styles.ownReplyText]}
              >
                {message.replyTo.sender.name}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.replyBody, own && styles.ownReplyText]}
              >
                {message.replyTo.isUnsent
                  ? t("Message unsent")
                  : message.replyTo.body ??
                    (message.replyTo.attachments[0]
                      ? attachmentLabel(message.replyTo.attachments[0], t)
                      : t("Message"))}
              </Text>
            </View>
          ) : null}
          {!unsent && message.attachments.length ? (
            <ChatAttachments
              attachments={message.attachments}
              chatId={message.chatId}
              onLongPress={openActions}
              own={own}
            />
          ) : null}
          {unsent || message.body ? (
            <Text
              style={[
                styles.body,
                own && styles.ownBody,
                unsent && styles.unsent,
                visualMediaMessage && styles.mediaCaption,
                visualMediaMessage &&
                  (own ? styles.ownMediaSurface : styles.otherMediaSurface),
              ]}
            >
              {unsent ? t("Message unsent") : message.body}
            </Text>
          ) : null}
        </Pressable>
        {message.reactions.length ? (
          <View style={[styles.reactions, own && styles.ownReactions]}>
            {message.reactions.map(({ reaction, count }) => (
              <Pressable
                accessibilityLabel={`${t(CHAT_REACTION_LABEL[reaction])}, ${count}`}
                accessibilityRole="button"
                accessibilityState={{ disabled: reactionsDisabled }}
                disabled={reactionsDisabled}
                key={reaction}
                onPress={() =>
                  onReaction(
                    message,
                    message.viewerReaction === reaction ? null : reaction,
                  )
                }
                style={({ pressed }) => [
                  styles.reaction,
                  message.viewerReaction === reaction && styles.viewerReaction,
                  reactionsDisabled && styles.disabledReaction,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.reactionEmoji}>
                  {CHAT_REACTION_EMOJI[reaction]}
                </Text>
                <Text style={styles.reactionCount}>{count}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {edited || showTimestamp ? (
          <View style={[styles.metaRow, styles.metaBelow]}>
            {edited ? <Text style={styles.meta}>{t("edited")}</Text> : null}
            {showTimestamp ? (
              <Text style={styles.meta}>
                {clockTime(message.createdAt, language)}
              </Text>
            ) : null}
          </View>
        ) : null}
        {own && lastOwnMessage && seenCount > 0 ? (
          <Text style={styles.seen}>
            {seenCount === 1
              ? t("Seen")
              : t("Seen by %{count}", { count: seenCount })}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function PendingMessageBubble({
  message,
  onRetry,
  showTimestamp,
}: {
  message: PendingChatMessage;
  onRetry: (message: PendingChatMessage) => void;
  showTimestamp: boolean;
}) {
  const { language, t } = useTranslation();
  const failed = message.status === "failed";
  const imageMessage =
    message.attachments.length > 0 &&
    message.attachments.every((attachment) => attachment.kind === "image");
  const visualMediaMessage =
    message.attachments.length > 0 &&
    message.attachments.every(
      (attachment) =>
        attachment.kind === "image" || attachment.kind === "video",
    );
  const compactImages = imageMessage && message.attachments.length > 1;
  const firstAttachment = message.attachments[0];
  const imageFrameSize = imageMessage
    ? compactImages
      ? {
          width: CHAT_IMAGE_FRAME_WIDTH,
          height: chatImageGridFrameHeight(message.attachments.length),
        }
      : chatMediaFrameSize(firstAttachment?.width, firstAttachment?.height)
    : undefined;
  return (
    <View style={[styles.messageRow, styles.ownRow]}>
      <View style={[styles.messageColumn, styles.ownColumn]}>
        <View
          style={[
            styles.bubble,
            styles.ownBubble,
            failed && styles.failedBubble,
            visualMediaMessage && styles.mediaMessageBubble,
          ]}
        >
          {message.replyTo ? (
            <View
              style={[
                styles.reply,
                styles.ownReply,
                visualMediaMessage && styles.mediaReply,
                visualMediaMessage && styles.ownMediaSurface,
              ]}
            >
              <Text
                numberOfLines={1}
                style={[styles.replyName, styles.ownReplyText]}
              >
                {message.replyTo.sender.name}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.replyBody, styles.ownReplyText]}
              >
                {message.replyTo.isUnsent
                  ? t("Message unsent")
                  : message.replyTo.body ??
                    (message.replyTo.attachments[0]
                      ? attachmentLabel(message.replyTo.attachments[0], t)
                      : t("Message"))}
              </Text>
            </View>
          ) : null}
          {message.attachments.length ? (
            <View
              style={[
                styles.pendingAttachments,
                imageMessage && styles.pendingImageGrid,
                imageFrameSize,
              ]}
            >
              {message.attachments.map((attachment) => {
                if (attachment.kind === "image") {
                  if (imageMessage) {
                    return (
                      <View
                        key={attachment.id}
                        style={
                          compactImages
                            ? styles.pendingGridImageFrame
                            : styles.pendingSingleImageFrame
                        }
                      >
                        <Image
                          accessibilityLabel={t("Photo")}
                          fadeDuration={0}
                          resizeMode="cover"
                          source={{ uri: attachment.uri }}
                          style={styles.pendingFramedImage}
                        />
                      </View>
                    );
                  }
                  return (
                    <Image
                      accessibilityLabel={t("Photo")}
                      fadeDuration={0}
                      key={attachment.id}
                      resizeMode="cover"
                      source={{ uri: attachment.uri }}
                      style={styles.pendingImage}
                    />
                  );
                }
                return (
                  <View
                    key={attachment.id}
                    style={[
                      styles.pendingAttachment,
                      attachment.kind === "video" && styles.pendingVideo,
                      attachment.kind === "video"
                        ? chatMediaFrameSize(attachment.width, attachment.height)
                        : null,
                    ]}
                  >
                    <Ionicons
                      color={colors.white}
                      name={
                        attachment.kind === "video"
                          ? "videocam"
                          : attachment.kind === "voice"
                            ? "mic"
                            : "document-text"
                      }
                      size={18}
                    />
                    <Text numberOfLines={1} style={styles.pendingAttachmentText}>
                      {attachmentLabel(attachment, t)}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}
          {message.body ? (
            <Text
              style={[
                styles.body,
                styles.ownBody,
                visualMediaMessage && styles.mediaCaption,
                visualMediaMessage && styles.ownMediaSurface,
              ]}
            >
              {message.body}
            </Text>
          ) : null}
        </View>
        <View style={[styles.metaRow, styles.metaBelow]}>
          {showTimestamp ? (
            <Text style={styles.meta}>
              {clockTime(message.createdAt, language)}
            </Text>
          ) : null}
          <Ionicons
            color={failed ? colors.danger : colors.faint}
            name={failed ? "alert-circle" : "time-outline"}
            size={11}
          />
        </View>
        {failed ? (
          <Pressable
            accessibilityHint={t("Tries to send this message again")}
            accessibilityRole="button"
            onPress={() => onRetry(message)}
            style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
          >
            <Ionicons color={colors.danger} name="refresh" size={14} />
            <Text style={styles.retryText}>{t("Not sent. Tap to retry.")}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  messageRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingHorizontal: spacing.sm,
  },
  ownRow: { justifyContent: "flex-end" },
  avatarColumn: { width: 30, minHeight: 30 },
  messageColumn: { maxWidth: "86%", alignItems: "flex-start", gap: 3 },
  ownColumn: { alignItems: "flex-end" },
  sender: {
    ...type.caption,
    color: colors.muted,
    marginLeft: spacing.sm,
    maxWidth: 210,
  },
  bubble: {
    maxWidth: "100%",
    borderRadius: 19,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  ownBubble: {
    backgroundColor: colors.primary,
    borderBottomRightRadius: radii.xs,
  },
  otherBubble: {
    backgroundColor: colors.surface,
    borderBottomLeftRadius: radii.xs,
  },
  mediaMessageBubble: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    backgroundColor: "transparent",
    borderRadius: 0,
  },
  mediaReply: {
    marginBottom: 0,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 18,
  },
  mediaCaption: {
    overflow: "hidden",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 18,
  },
  ownMediaSurface: { backgroundColor: colors.primary },
  otherMediaSurface: { backgroundColor: colors.surface },
  failedBubble: { backgroundColor: colors.danger },
  pressed: { opacity: 0.78 },
  body: { ...type.body, color: colors.ink },
  ownBody: { color: colors.white },
  unsent: { color: colors.faint, fontStyle: "italic" },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 5,
  },
  metaBelow: {
    minHeight: 13,
    paddingHorizontal: spacing.sm,
  },
  meta: { ...type.caption, fontSize: 9, lineHeight: 11, color: colors.faint },
  reply: {
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    paddingLeft: spacing.sm,
    marginBottom: 2,
  },
  ownReply: { borderLeftColor: "rgba(255,255,255,0.75)" },
  replyName: { ...type.caption, color: colors.primaryDark, fontWeight: "800" },
  replyBody: { ...type.caption, color: colors.muted },
  ownReplyText: { color: "rgba(255,255,255,0.84)" },
  reactions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    marginTop: -6,
    marginLeft: spacing.sm,
  },
  ownReactions: {
    justifyContent: "flex-end",
    marginLeft: 0,
    marginRight: spacing.sm,
  },
  reaction: {
    minHeight: 27,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  viewerReaction: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryFaint,
  },
  disabledReaction: { opacity: 0.58 },
  reactionEmoji: { fontSize: 14 },
  reactionCount: {
    ...type.caption,
    fontSize: 11,
    color: colors.inkSoft,
    fontWeight: "700",
  },
  seen: {
    ...type.caption,
    fontSize: 10,
    color: colors.faint,
    marginRight: spacing.sm,
  },
  retry: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginRight: spacing.sm,
  },
  retryText: { ...type.caption, color: colors.danger, fontWeight: "700" },
  pendingAttachments: {
    maxWidth: CHAT_IMAGE_FRAME_WIDTH,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  pendingImage: {
    width: 116,
    height: 96,
    borderRadius: radii.sm,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  pendingImageGrid: {
    gap: 2,
    overflow: "hidden",
    borderRadius: radii.lg,
    backgroundColor: colors.surfaceSunken,
  },
  pendingSingleImageFrame: {
    width: "100%",
    height: "100%",
    overflow: "hidden",
  },
  pendingGridImageFrame: {
    width: CHAT_IMAGE_GRID_CELL_SIZE,
    height: CHAT_IMAGE_GRID_CELL_SIZE,
    overflow: "hidden",
  },
  pendingFramedImage: { ...StyleSheet.absoluteFill },
  pendingAttachment: {
    maxWidth: 230,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  pendingVideo: {
    maxWidth: CHAT_IMAGE_FRAME_WIDTH,
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
    borderRadius: radii.md,
    backgroundColor: colors.navyDeep,
  },
  pendingAttachmentText: {
    flexShrink: 1,
    ...type.caption,
    color: colors.white,
    fontWeight: "700",
  },
});

import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { AuthorAvatar } from "@/components/authenticated-avatar";
import { ChatAttachments } from "@/components/chat-attachments";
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
  lastOwnMessage,
  reactionsDisabled = false,
  onLongPress,
  onReaction,
}: {
  message: ChatMessage;
  viewerId: string;
  showSender: boolean;
  lastOwnMessage: boolean;
  reactionsDisabled?: boolean;
  onLongPress: (message: ChatMessage) => void;
  onReaction: (message: ChatMessage, reaction: ChatReaction | null) => void;
}) {
  const { language, t } = useTranslation();
  const own = message.sender.id === viewerId;
  const unsent = message.unsentAt !== null;
  const seenCount = message.seenByUserIds.filter(
    (id) => id !== viewerId,
  ).length;
  const edited = !unsent && message.updatedAt !== message.createdAt;
  const accessibleContent = unsent
    ? t("Message unsent")
    : message.body ??
      (message.attachments[0]
        ? attachmentLabel(message.attachments[0], t)
        : t("Message"));

  return (
    <View style={[styles.messageRow, own && styles.ownRow]}>
      {!own ? (
        <View style={styles.avatarColumn}>
          {showSender ? (
            <AuthorAvatar author={message.sender} size={30} />
          ) : null}
        </View>
      ) : null}
      <View style={[styles.messageColumn, own && styles.ownColumn]}>
        {!own && showSender ? (
          <Text numberOfLines={1} style={styles.sender}>
            {message.sender.name}
          </Text>
        ) : null}
        <Pressable
          accessibilityHint={t("Hold for message actions")}
          accessibilityLabel={accessibleContent}
          accessibilityRole="button"
          delayLongPress={300}
          onLongPress={() => onLongPress(message)}
          style={({ pressed }) => [
            styles.bubble,
            own ? styles.ownBubble : styles.otherBubble,
            pressed && styles.pressed,
          ]}
        >
          {message.replyTo ? (
            <View style={[styles.reply, own && styles.ownReply]}>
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
              own={own}
            />
          ) : null}
          {unsent || message.body ? (
            <Text
              style={[
                styles.body,
                own && styles.ownBody,
                unsent && styles.unsent,
              ]}
            >
              {unsent ? t("Message unsent") : message.body}
            </Text>
          ) : null}
          <View style={styles.metaRow}>
            {edited ? (
              <Text style={[styles.meta, own && styles.ownMeta]}>
                {t("edited")}
              </Text>
            ) : null}
            <Text style={[styles.meta, own && styles.ownMeta]}>
              {clockTime(message.createdAt, language)}
            </Text>
          </View>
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
}: {
  message: PendingChatMessage;
  onRetry: (message: PendingChatMessage) => void;
}) {
  const { language, t } = useTranslation();
  const failed = message.status === "failed";
  return (
    <View style={[styles.messageRow, styles.ownRow]}>
      <View style={[styles.messageColumn, styles.ownColumn]}>
        <View
          style={[
            styles.bubble,
            styles.ownBubble,
            failed && styles.failedBubble,
          ]}
        >
          {message.replyTo ? (
            <View style={[styles.reply, styles.ownReply]}>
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
            <View style={styles.pendingAttachments}>
              {message.attachments.map((attachment) =>
                attachment.kind === "image" ? (
                  <Image
                    accessibilityLabel={t("Photo")}
                    contentFit="cover"
                    key={attachment.id}
                    source={attachment.uri}
                    style={styles.pendingImage}
                  />
                ) : (
                  <View key={attachment.id} style={styles.pendingAttachment}>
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
                ),
              )}
            </View>
          ) : null}
          {message.body ? <Text style={styles.ownBody}>{message.body}</Text> : null}
          <View style={styles.metaRow}>
            <Text style={styles.ownMeta}>
              {clockTime(message.createdAt, language)}
            </Text>
            <Ionicons
              color="rgba(255,255,255,0.78)"
              name={failed ? "alert-circle" : "time-outline"}
              size={13}
            />
          </View>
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
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  ownRow: { justifyContent: "flex-end" },
  avatarColumn: { width: 30, minHeight: 30 },
  messageColumn: { maxWidth: "78%", alignItems: "flex-start", gap: 3 },
  ownColumn: { alignItems: "flex-end" },
  sender: {
    ...type.caption,
    color: colors.muted,
    marginLeft: spacing.sm,
    maxWidth: 210,
  },
  bubble: {
    maxWidth: "100%",
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    gap: 5,
  },
  ownBubble: {
    backgroundColor: colors.primary,
    borderBottomRightRadius: radii.xs,
  },
  otherBubble: {
    backgroundColor: colors.surface,
    borderBottomLeftRadius: radii.xs,
  },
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
  meta: { ...type.caption, fontSize: 10, lineHeight: 12, color: colors.faint },
  ownMeta: { color: "rgba(255,255,255,0.74)" },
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
    maxWidth: 250,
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
  pendingAttachment: {
    maxWidth: 230,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  pendingAttachmentText: {
    flexShrink: 1,
    ...type.caption,
    color: colors.white,
    fontWeight: "700",
  },
});

import Ionicons from "@expo/vector-icons/Ionicons";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { AuthorAvatar } from "@/components/authenticated-avatar";
import { colors, radii, spacing, type } from "@/constants/theme";
import { useTranslation } from "@/i18n/use-translation";
import type { ChatSummary } from "@/services/chat-contract";
import { relativeTime } from "@/utils/format";

export function ChatListItem({
  chat,
  viewerId,
  onPress,
  onPressIn,
}: {
  chat: ChatSummary;
  viewerId: string;
  onPress: () => void;
  onPressIn?: () => void;
}) {
  const { language, t } = useTranslation();
  const peer =
    chat.kind === "direct"
      ? chat.members.find((member) => member.id !== viewerId)
      : null;
  const message = chat.lastMessage;
  const title = chat.kind === "community" ? t("Community chat") : chat.title;
  const attachment = message?.attachments[0];
  const attachmentPreview = !attachment
    ? ""
    : attachment.kind === "image"
      ? t("Photo")
      : attachment.kind === "video"
        ? t("Video")
        : attachment.kind === "voice"
          ? t("Voice message")
          : attachment.fileName;
  const preview = !message
    ? t("No messages yet")
    : message.unsentAt
      ? t("Message unsent")
      : `${message.sender.id === viewerId ? t("You") : message.sender.name}: ${message.body ?? attachmentPreview}`;

  return (
    <Pressable
      accessibilityHint={t("Opens this conversation")}
      accessibilityLabel={`${title}. ${preview}`}
      accessibilityRole="button"
      onPress={onPress}
      onPressIn={onPressIn}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {peer ? (
        <AuthorAvatar author={peer} size={52} />
      ) : (
        <View
          style={[
            styles.kindAvatar,
            chat.kind === "community"
              ? styles.communityAvatar
              : styles.groupAvatar,
          ]}
        >
          <Ionicons
            color={
              chat.kind === "community" ? colors.white : colors.primaryDark
            }
            name={chat.kind === "community" ? "earth" : "people"}
            size={25}
          />
        </View>
      )}
      <View style={styles.copy}>
        <View style={styles.headingRow}>
          <Text
            numberOfLines={1}
            style={[styles.title, chat.unreadCount > 0 && styles.unreadTitle]}
          >
            {title}
          </Text>
          {message ? (
            <Text
              style={[styles.time, chat.unreadCount > 0 && styles.unreadTime]}
            >
              {relativeTime(message.createdAt, language)}
            </Text>
          ) : null}
        </View>
        <View style={styles.previewRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.preview,
              chat.unreadCount > 0 && styles.unreadPreview,
            ]}
          >
            {preview}
          </Text>
          {chat.muted ? (
            <Ionicons
              color={colors.faint}
              name="notifications-off-outline"
              size={15}
            />
          ) : null}
          {chat.unreadCount > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>
                {chat.unreadCount > 99 ? "99+" : chat.unreadCount}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 78,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.primaryFaint },
  kindAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  groupAvatar: { backgroundColor: colors.primarySoft },
  communityAvatar: { backgroundColor: colors.primary },
  copy: { flex: 1, minWidth: 0, gap: 5 },
  headingRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { flex: 1, ...type.bodyStrong, fontWeight: "700", color: colors.ink },
  unreadTitle: { fontWeight: "800" },
  time: { ...type.caption, color: colors.faint },
  unreadTime: { color: colors.primary, fontWeight: "700" },
  previewRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  preview: { flex: 1, ...type.callout, color: colors.muted },
  unreadPreview: { color: colors.inkSoft, fontWeight: "600" },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: radii.pill,
    paddingHorizontal: 6,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    ...type.caption,
    fontSize: 11,
    lineHeight: 14,
    color: colors.white,
    fontWeight: "800",
  },
});

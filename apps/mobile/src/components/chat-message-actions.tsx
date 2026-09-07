import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useMemo, useState } from "react";
import {
  Animated,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  CHAT_REACTION_EMOJI,
  CHAT_REACTION_LABEL,
} from "@/components/chat-message-bubble";
import { colors, radii, shadow, spacing, type } from "@/constants/theme";
import { useTranslation } from "@/i18n/use-translation";
import {
  CHAT_REACTIONS,
  type ChatReaction,
} from "@/services/chat-contract";

type IconName = keyof typeof Ionicons.glyphMap;

export interface MessageAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface MessageAction {
  icon: IconName;
  label: string;
  onPress: () => void;
  tone?: "default" | "danger";
}

const REACTION_HEIGHT = 58;
const REACTION_GAP = 3;
const ACTION_TRAY_HEIGHT = 112;

/** Messenger-style message controls: reactions stay beside the message and actions stay by the thumb. */
export function ChatMessageActions({
  anchor,
  canEdit,
  canReact,
  canReply,
  canReport,
  canUnsend,
  downloadLabel,
  onDismiss,
  onDownload,
  onEdit,
  onReact,
  onReply,
  onReport,
  onUnsend,
  reactionPending,
  viewerReaction,
}: {
  anchor: MessageAnchor;
  canEdit: boolean;
  canReact: boolean;
  canReply: boolean;
  canReport: boolean;
  canUnsend: boolean;
  downloadLabel: string | null;
  onDismiss: () => void;
  onDownload: () => void;
  onEdit: () => void;
  onReact: (reaction: ChatReaction | null) => void;
  onReply: () => void;
  onReport: () => void;
  onUnsend: () => void;
  reactionPending: boolean;
  viewerReaction: ChatReaction | null;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const [overlayHeight, setOverlayHeight] = useState(height);
  const [reactionEntrance] = useState(() => new Animated.Value(0));
  const [actionEntrance] = useState(() => new Animated.Value(0));

  const actions = useMemo<MessageAction[]>(() => {
    const next: MessageAction[] = [];
    if (canReply)
      next.push({
        icon: "return-down-back-outline",
        label: t("Reply"),
        onPress: onReply,
      });
    if (downloadLabel)
      next.push({
        icon: "download-outline",
        label: downloadLabel,
        onPress: onDownload,
      });
    if (canEdit)
      next.push({
        icon: "create-outline",
        label: t("Edit message"),
        onPress: onEdit,
      });
    if (canUnsend)
      next.push({
        icon: "trash-outline",
        label: t("Unsend"),
        onPress: onUnsend,
        tone: "danger",
      });
    if (canReport)
      next.push({
        icon: "flag-outline",
        label: t("Report message"),
        onPress: onReport,
        tone: "danger",
      });
    return next;
  }, [
    canEdit,
    canReply,
    canReport,
    canUnsend,
    downloadLabel,
    onDownload,
    onEdit,
    onReply,
    onReport,
    onUnsend,
    t,
  ]);

  useEffect(() => {
    Animated.parallel([
      Animated.spring(reactionEntrance, {
        toValue: 1,
        useNativeDriver: true,
        speed: 24,
        bounciness: 8,
      }),
      Animated.spring(actionEntrance, {
        toValue: 1,
        useNativeDriver: true,
        speed: 18,
        bounciness: 4,
      }),
    ]).start();
  }, [actionEntrance, reactionEntrance]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        onDismiss();
        return true;
      },
    );
    return () => subscription.remove();
  }, [onDismiss]);

  const reactionWidth = Math.min(width - spacing.lg, 312);
  const reactionLeft = Math.min(
    width - reactionWidth - spacing.sm,
    Math.max(spacing.sm, anchor.x + anchor.width / 2 - reactionWidth / 2),
  );
  const trayWidth = Math.min(width - spacing.lg, 430);
  const trayLeft = (width - trayWidth) / 2;
  const trayBottom = Math.max(insets.bottom, spacing.sm) + spacing.sm;
  const trayTop = overlayHeight - trayBottom - ACTION_TRAY_HEIGHT;
  const reactionTop = Math.max(
    spacing.sm,
    Math.min(
      anchor.y - REACTION_GAP - REACTION_HEIGHT,
      trayTop - REACTION_GAP - REACTION_HEIGHT,
    ),
  );

  return (
    <View
      accessibilityViewIsModal
      onLayout={(event) => setOverlayHeight(event.nativeEvent.layout.height)}
      style={styles.root}
    >
        <Pressable
          accessibilityLabel={t("Close")}
          accessibilityRole="button"
          onPress={onDismiss}
          style={styles.backdrop}
        />
        {canReact ? (
          <Animated.View
            accessibilityRole="menu"
            style={[
              styles.reactions,
              shadow.lg,
              {
                left: reactionLeft,
                top: reactionTop,
                width: reactionWidth,
                opacity: reactionEntrance,
                transform: [
                  {
                    scale: reactionEntrance.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.84, 1],
                    }),
                  },
                  {
                    translateY: reactionEntrance.interpolate({
                      inputRange: [0, 1],
                      outputRange: [10, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            {CHAT_REACTIONS.map((reaction) => {
              const selected = viewerReaction === reaction;
              return (
                <Pressable
                  accessibilityLabel={t(CHAT_REACTION_LABEL[reaction])}
                  accessibilityRole="menuitem"
                  accessibilityState={{ disabled: reactionPending, selected }}
                  disabled={reactionPending}
                  key={reaction}
                  onPress={() => onReact(selected ? null : reaction)}
                  style={({ pressed }) => [
                    styles.reaction,
                    selected && styles.reactionSelected,
                    pressed && styles.reactionPressed,
                  ]}
                >
                  <Text style={styles.reactionEmoji}>
                    {CHAT_REACTION_EMOJI[reaction]}
                  </Text>
                </Pressable>
              );
            })}
          </Animated.View>
        ) : null}
        {actions.length ? (
          <Animated.View
            accessibilityRole="menu"
            style={[
              styles.actionTray,
              shadow.lg,
              {
                bottom: trayBottom,
                left: trayLeft,
                width: trayWidth,
                opacity: actionEntrance,
                transform: [
                  {
                    translateY: actionEntrance.interpolate({
                      inputRange: [0, 1],
                      outputRange: [90, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            <View style={styles.grabber} />
            <View style={styles.actionRow}>
              {actions.map((action) => {
                const danger = action.tone === "danger";
                return (
                  <Pressable
                    accessibilityLabel={action.label}
                    accessibilityRole="menuitem"
                    key={action.label}
                    onPress={action.onPress}
                    style={({ pressed }) => [
                      styles.action,
                      pressed && styles.actionPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.actionIcon,
                        danger && styles.actionIconDanger,
                      ]}
                    >
                      <Ionicons
                        color={danger ? colors.danger : colors.primaryDark}
                        name={action.icon}
                        size={21}
                      />
                    </View>
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.actionLabel,
                        danger && styles.actionLabelDanger,
                      ]}
                    >
                      {action.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </Animated.View>
        ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
    elevation: 100,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  reactions: {
    position: "absolute",
    height: REACTION_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    paddingHorizontal: 6,
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSoft,
    backgroundColor: colors.surface,
  },
  reaction: {
    width: 46,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 23,
  },
  reactionSelected: {
    borderWidth: 2,
    borderColor: colors.primary,
    backgroundColor: colors.primaryFaint,
  },
  reactionPressed: { transform: [{ scale: 1.18 }, { translateY: -4 }] },
  reactionEmoji: { fontSize: 27, lineHeight: 34 },
  actionTray: {
    position: "absolute",
    minHeight: 112,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSoft,
    backgroundColor: colors.surface,
  },
  grabber: {
    width: 36,
    height: 4,
    alignSelf: "center",
    marginBottom: spacing.sm,
    borderRadius: 2,
    backgroundColor: colors.border,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "center",
  },
  action: {
    flex: 1,
    maxWidth: 96,
    minHeight: 76,
    alignItems: "center",
    gap: 5,
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.xs,
    borderRadius: radii.md,
  },
  actionPressed: { backgroundColor: colors.surfaceSunken },
  actionIcon: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 21,
    backgroundColor: colors.primaryFaint,
  },
  actionIconDanger: { backgroundColor: colors.dangerSoft },
  actionLabel: {
    ...type.caption,
    fontSize: 10,
    lineHeight: 13,
    color: colors.inkSoft,
    fontWeight: "700",
    textAlign: "center",
  },
  actionLabelDanger: { color: colors.danger },
});

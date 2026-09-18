import Ionicons from "@expo/vector-icons/Ionicons";
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from "expo-audio";
import * as Sharing from "expo-sharing";
import { useVideoPlayer, VideoView } from "expo-video";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from "react-native";
import { router, type Href } from "expo-router";

import { AuthenticatedChatImage } from "@/components/authenticated-chat-image";
import { colors, radii, spacing, type } from "@/constants/theme";
import { useTranslation } from "@/i18n/use-translation";
import { apiUrl, refreshAccessTokenNow } from "@/services/api";
import { chatAttachmentContentPath } from "@/services/chat-api";
import type { ChatAttachment } from "@/services/chat-contract";
import { serializeChatMediaRouteImages } from "@/services/chat-media-route";
import { downloadChatAttachment } from "@/services/chat-media-save";
import {
  clockDuration,
  humanFileSize,
} from "@/services/chat-media-policy";
import {
  getAccessTokenSnapshot,
  subscribeToAccessToken,
} from "@/services/token-storage";

function attachmentUrl(chatId: string, attachmentId: string): string {
  return apiUrl(chatAttachmentContentPath(chatId, attachmentId));
}

function useBearerToken(): string | null {
  return useSyncExternalStore(
    subscribeToAccessToken,
    getAccessTokenSnapshot,
    getAccessTokenSnapshot,
  );
}

function ChatImageGrid({
  attachments,
  chatId,
  onLongPress,
}: {
  attachments: ChatAttachment[];
  chatId: string;
  onLongPress?: (event: GestureResponderEvent) => void;
}) {
  const { t } = useTranslation();
  const compact = attachments.length > 1;
  const longPressTriggered = useRef(false);
  const open = () => {
    router.push(
      {
        pathname: "/chat/[id]/media",
        params: {
          id: chatId,
          images: serializeChatMediaRouteImages(attachments),
          mode: compact ? "gallery" : "viewer",
        },
      } as unknown as Href,
    );
  };

  return (
    <Pressable
      accessibilityLabel={t("Photo")}
      accessibilityRole="button"
      delayLongPress={300}
      onLongPress={(event) => {
        longPressTriggered.current = true;
        onLongPress?.(event);
      }}
      onPress={() => {
        if (!longPressTriggered.current) open();
      }}
      onPressIn={() => {
        longPressTriggered.current = false;
      }}
      style={({ pressed }) => [
        styles.imageGrid,
        !compact && styles.singleImageGrid,
        pressed && styles.imagePressed,
      ]}
    >
      {attachments.map((attachment) => {
        const ratio =
          !compact && attachment.width && attachment.height
            ? Math.min(4 / 3, Math.max(3 / 4, attachment.width / attachment.height))
            : undefined;
        return (
          <AuthenticatedChatImage
            accessibilityLabel={t("Photo")}
            attachmentId={attachment.id}
            chatId={chatId}
            // A single image's frame is already shaped from its stored
            // dimensions. `cover` therefore fills it without cropping, while
            // avoiding Expo Image's small, centered intrinsic-size rendering
            // seen with `contain` on some Android devices.
            contentFit="cover"
            key={attachment.id}
            style={
              compact
                ? styles.gridImage
                : [styles.singleImage, ratio ? { aspectRatio: ratio } : null]
            }
          />
        );
      })}
      {compact ? (
        <View pointerEvents="none" style={styles.galleryBadge}>
          <Ionicons color={colors.white} name="images" size={14} />
          <Text style={styles.galleryBadgeText}>{attachments.length}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function ChatVideo({
  attachment,
  chatId,
  onLongPress,
}: {
  attachment: ChatAttachment;
  chatId: string;
  onLongPress?: (event: GestureResponderEvent) => void;
}) {
  const { t } = useTranslation();
  const token = useBearerToken();
  const longPressTriggered = useRef(false);
  const source = useMemo(
    () =>
      token
        ? {
            uri: attachmentUrl(chatId, attachment.id),
            headers: { Authorization: `Bearer ${token}` },
            contentType: "progressive" as const,
          }
        : null,
    [attachment.id, chatId, token],
  );
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
    instance.muted = true;
    instance.pause();
  });
  const open = () => {
    router.push(
      {
        pathname: "/chat/[id]/video",
        params: {
          id: chatId,
          attachmentId: attachment.id,
          contentType: attachment.contentType,
          fileName: attachment.fileName,
        },
      } as unknown as Href,
    );
  };
  return (
    <View style={styles.videoPoster}>
      {source ? (
        <VideoView
          contentFit="cover"
          nativeControls={false}
          player={player}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          surfaceType="textureView"
        />
      ) : null}
      <View pointerEvents="none" style={styles.videoOverlay}>
        <View style={styles.playBadge}>
          <Ionicons color={colors.white} name="play" size={25} />
        </View>
        <Text style={styles.videoLabel}>{t("Video")}</Text>
      </View>
      {/* This sits above TextureView, so the player cannot steal tap or hold gestures. */}
      <Pressable
        accessibilityHint={t("Plays this video")}
        accessibilityLabel={t("Video")}
        accessibilityRole="button"
        delayLongPress={300}
        onLongPress={(event) => {
          longPressTriggered.current = true;
          onLongPress?.(event);
        }}
        onPress={() => {
          if (!longPressTriggered.current) open();
        }}
        onPressIn={() => {
          longPressTriggered.current = false;
        }}
        style={({ pressed }) => [
          styles.videoTouchLayer,
          pressed && styles.pressed,
        ]}
      />
    </View>
  );
}

function ChatVoice({
  attachment,
  chatId,
  own,
}: {
  attachment: ChatAttachment;
  chatId: string;
  own: boolean;
}) {
  const { t } = useTranslation();
  const token = useBearerToken();
  const [started, setStarted] = useState(false);
  const recovered = useRef(false);
  const source = useMemo(
    () =>
      token
        ? {
            uri: attachmentUrl(chatId, attachment.id),
            headers: { Authorization: `Bearer ${token}` },
            name: attachment.fileName,
          }
        : null,
    [attachment.fileName, attachment.id, chatId, token],
  );
  const player = useAudioPlayer(null, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    if (!started || !source) return;
    player.replace(source);
  }, [player, source, started]);

  useEffect(() => {
    if (!status.error || recovered.current) return;
    recovered.current = true;
    void refreshAccessTokenNow();
  }, [status.error]);

  const toggle = async () => {
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (!started) {
      if (!source) return;
      recovered.current = false;
      player.replace(source);
      setStarted(true);
      player.play();
      return;
    }
    if (status.playing) player.pause();
    else {
      if (status.didJustFinish) await player.seekTo(0);
      player.play();
    }
  };
  const currentMs = status.currentTime * 1_000;
  const durationMs =
    status.duration > 0 ? status.duration * 1_000 : attachment.durationMs;
  return (
    <View style={styles.voice}>
      <Pressable
        accessibilityLabel={status.playing ? t("Pause") : t("Play")}
        accessibilityRole="button"
        onPress={() => void toggle()}
        style={({ pressed }) => [
          styles.voiceButton,
          own && styles.ownVoiceButton,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons
          color={own ? colors.primaryDark : colors.white}
          name={status.playing ? "pause" : "play"}
          size={20}
        />
      </Pressable>
      <View style={styles.voiceCopy}>
        <View style={[styles.voiceTrack, own && styles.ownVoiceTrack]}>
          <View
            style={[
              styles.voiceProgress,
              own && styles.ownVoiceProgress,
              {
                width: `${Math.min(
                  100,
                  durationMs ? (currentMs / durationMs) * 100 : 0,
                )}%`,
              },
            ]}
          />
        </View>
        <Text style={[styles.voiceTime, own && styles.ownVoiceTime]}>
          {clockDuration(started ? currentMs : durationMs)}
        </Text>
      </View>
    </View>
  );
}

function ChatFile({
  attachment,
  chatId,
  own,
}: {
  attachment: ChatAttachment;
  chatId: string;
  own: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const open = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const file = await downloadChatAttachment(chatId, attachment);
      if (!(await Sharing.isAvailableAsync()))
        throw new Error(t("File sharing is not available on this device."));
      await Sharing.shareAsync(file.uri, {
        dialogTitle: attachment.fileName,
        mimeType: attachment.contentType,
      });
    } catch (error) {
      Alert.alert(
        t("Could not open file"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    } finally {
      setBusy(false);
    }
  }, [attachment, busy, chatId, t]);
  return (
    <Pressable
      accessibilityHint={t("Downloads and opens this file")}
      accessibilityLabel={attachment.fileName}
      accessibilityRole="button"
      disabled={busy}
      onPress={() => void open()}
      style={({ pressed }) => [
        styles.file,
        own && styles.ownFile,
        (pressed || busy) && styles.pressed,
      ]}
    >
      <View style={[styles.fileIcon, own && styles.ownFileIcon]}>
        {busy ? (
          <ActivityIndicator color={own ? colors.white : colors.primary} />
        ) : (
          <Ionicons
            color={own ? colors.white : colors.primary}
            name="document-text-outline"
            size={23}
          />
        )}
      </View>
      <View style={styles.fileCopy}>
        <Text
          numberOfLines={2}
          style={[styles.fileName, own && styles.ownFileText]}
        >
          {attachment.fileName}
        </Text>
        <Text style={[styles.fileSize, own && styles.ownFileMeta]}>
          {humanFileSize(attachment.byteSize)}
        </Text>
      </View>
      <Ionicons
        color={own ? "rgba(255,255,255,0.8)" : colors.faint}
        name="share-outline"
        size={19}
      />
    </Pressable>
  );
}

export function ChatAttachments({
  attachments,
  chatId,
  onLongPress,
  own,
}: {
  attachments: ChatAttachment[];
  chatId: string;
  onLongPress?: (event: GestureResponderEvent) => void;
  own: boolean;
}) {
  if (!attachments.length) return null;
  if (attachments.every((attachment) => attachment.kind === "image"))
    return (
      <ChatImageGrid
        attachments={attachments}
        chatId={chatId}
        onLongPress={onLongPress}
      />
    );
  const attachment = attachments[0]!;
  if (attachment.kind === "video")
    return (
      <ChatVideo
        attachment={attachment}
        chatId={chatId}
        onLongPress={onLongPress}
      />
    );
  if (attachment.kind === "voice")
    return (
      <ChatVoice attachment={attachment} chatId={chatId} own={own} />
    );
  return <ChatFile attachment={attachment} chatId={chatId} own={own} />;
}

const styles = StyleSheet.create({
  imageGrid: {
    width: 258,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 2,
    overflow: "hidden",
    borderRadius: radii.lg,
    backgroundColor: colors.surfaceSunken,
  },
  singleImageGrid: { width: 258 },
  singleImage: {
    width: 258,
    minHeight: 178,
    maxHeight: 352,
    aspectRatio: 4 / 3,
    backgroundColor: colors.surfaceSunken,
  },
  gridImage: {
    width: 128,
    height: 128,
    backgroundColor: colors.surfaceSunken,
  },
  imagePressed: { opacity: 0.9, transform: [{ scale: 0.99 }] },
  galleryBadge: {
    position: "absolute",
    right: spacing.sm,
    bottom: spacing.sm,
    height: 28,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    borderRadius: radii.pill,
    backgroundColor: "rgba(5,36,48,0.72)",
  },
  galleryBadgeText: {
    ...type.caption,
    color: colors.white,
    fontWeight: "800",
  },
  videoPoster: {
    width: 250,
    height: 165,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.navyDeep,
    overflow: "hidden",
  },
  videoTouchLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 2,
  },
  videoOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  playBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.onDarkSoft,
    backgroundColor: colors.scrimSoft,
  },
  videoLabel: { ...type.caption, color: colors.onDarkSoft, fontWeight: "700" },
  voice: {
    width: 235,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  voiceButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  ownVoiceButton: { backgroundColor: colors.white },
  voiceCopy: { flex: 1, gap: 4 },
  voiceTrack: {
    height: 4,
    borderRadius: radii.pill,
    overflow: "hidden",
    backgroundColor: colors.border,
  },
  ownVoiceTrack: { backgroundColor: "rgba(255,255,255,0.35)" },
  voiceProgress: { height: "100%", backgroundColor: colors.primary },
  ownVoiceProgress: { backgroundColor: colors.white },
  voiceTime: { ...type.caption, fontSize: 10, color: colors.faint },
  ownVoiceTime: { color: "rgba(255,255,255,0.76)" },
  file: {
    width: 245,
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceSunken,
  },
  ownFile: { backgroundColor: "rgba(255,255,255,0.16)" },
  fileIcon: {
    width: 42,
    height: 42,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primaryFaint,
  },
  ownFileIcon: { backgroundColor: "rgba(255,255,255,0.16)" },
  fileCopy: { flex: 1, minWidth: 0 },
  fileName: { ...type.callout, color: colors.ink, fontWeight: "700" },
  fileSize: { ...type.caption, color: colors.muted },
  ownFileText: { color: colors.white },
  ownFileMeta: { color: "rgba(255,255,255,0.74)" },
  pressed: { opacity: 0.78 },
});

import { Ionicons } from "@expo/vector-icons";
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from "expo-audio";
import { File } from "expo-file-system";
import { Image } from "expo-image";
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
} from "react-native";

import { colors, radii, spacing, type } from "@/constants/theme";
import { useTranslation } from "@/i18n/use-translation";
import { apiUrl, refreshAccessTokenNow } from "@/services/api";
import { chatAttachmentContentPath } from "@/services/chat-api";
import type { ChatAttachment } from "@/services/chat-contract";
import { chatAttachmentDownloadDestination } from "@/services/chat-media-cache";
import {
  clockDuration,
  humanFileSize,
} from "@/services/chat-media-policy";
import {
  getAccessToken,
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

function AuthenticatedChatImage({
  attachment,
  chatId,
  compact,
}: {
  attachment: ChatAttachment;
  chatId: string;
  compact: boolean;
}) {
  const token = useBearerToken();
  const recovered = useRef(false);
  useEffect(() => {
    recovered.current = false;
  }, [attachment.id]);
  const source = useMemo(
    () =>
      token
        ? {
            uri: attachmentUrl(chatId, attachment.id),
            headers: { Authorization: `Bearer ${token}` },
            cacheKey: `chat:${chatId}:${attachment.id}`,
          }
        : null,
    [attachment.id, chatId, token],
  );
  return (
    <Image
      accessibilityLabel="Photo"
      cachePolicy="memory-disk"
      contentFit="cover"
      onError={() => {
        if (recovered.current) return;
        recovered.current = true;
        void refreshAccessTokenNow();
      }}
      recyclingKey={`chat:${chatId}:${attachment.id}`}
      source={source}
      style={compact ? styles.gridImage : styles.singleImage}
      transition={140}
    />
  );
}

function ChatImageGrid({
  attachments,
  chatId,
}: {
  attachments: ChatAttachment[];
  chatId: string;
}) {
  const compact = attachments.length > 1;
  return (
    <View style={[styles.imageGrid, !compact && styles.singleImageGrid]}>
      {attachments.map((attachment) => (
        <AuthenticatedChatImage
          attachment={attachment}
          chatId={chatId}
          compact={compact}
          key={attachment.id}
        />
      ))}
    </View>
  );
}

function ChatVideo({
  attachment,
  chatId,
}: {
  attachment: ChatAttachment;
  chatId: string;
}) {
  const { t } = useTranslation();
  const [started, setStarted] = useState(false);
  if (!started) {
    return (
      <Pressable
        accessibilityHint={t("Plays this video")}
        accessibilityLabel={t("Video")}
        accessibilityRole="button"
        onPress={() => setStarted(true)}
        style={({ pressed }) => [
          styles.videoPoster,
          pressed && styles.pressed,
        ]}
      >
        <View style={styles.playBadge}>
          <Ionicons color={colors.white} name="play" size={25} />
        </View>
        <Text style={styles.videoLabel}>{t("Video")}</Text>
      </Pressable>
    );
  }
  return <ChatVideoPlayer attachment={attachment} chatId={chatId} />;
}

function ChatVideoPlayer({
  attachment,
  chatId,
}: {
  attachment: ChatAttachment;
  chatId: string;
}) {
  const token = useBearerToken();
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
  const player = useVideoPlayer(source, (instance) => instance.play());
  return (
    <VideoView
      accessibilityLabel="Video"
      contentFit="contain"
      fullscreenOptions={{ enable: true }}
      nativeControls
      player={player}
      style={styles.video}
    />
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

async function downloadAttachment(
  chatId: string,
  attachment: ChatAttachment,
): Promise<File> {
  const destination = chatAttachmentDownloadDestination(attachment);
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await getAccessToken();
    if (!token) throw new Error("Your session is no longer available");
    try {
      return await File.downloadFileAsync(
        attachmentUrl(chatId, attachment.id),
        destination,
        {
          headers: { Authorization: `Bearer ${token}` },
          idempotent: true,
        },
      );
    } catch (error) {
      lastError = error;
      if (attempt === 0 && (await refreshAccessTokenNow())) continue;
      try {
        if (destination.exists) destination.delete();
      } catch {
        // Android may leave a partial download; cleanup is best effort.
      }
      break;
    }
  }
  throw lastError;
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
      const file = await downloadAttachment(chatId, attachment);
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
  own,
}: {
  attachments: ChatAttachment[];
  chatId: string;
  own: boolean;
}) {
  if (!attachments.length) return null;
  if (attachments.every((attachment) => attachment.kind === "image"))
    return <ChatImageGrid attachments={attachments} chatId={chatId} />;
  const attachment = attachments[0]!;
  if (attachment.kind === "video")
    return <ChatVideo attachment={attachment} chatId={chatId} />;
  if (attachment.kind === "voice")
    return (
      <ChatVoice attachment={attachment} chatId={chatId} own={own} />
    );
  return <ChatFile attachment={attachment} chatId={chatId} own={own} />;
}

const styles = StyleSheet.create({
  imageGrid: {
    width: 250,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 3,
    overflow: "hidden",
    borderRadius: radii.md,
  },
  singleImageGrid: { width: 250 },
  singleImage: { width: 250, height: 190, backgroundColor: colors.surfaceSunken },
  gridImage: { width: 123.5, height: 123.5, backgroundColor: colors.surfaceSunken },
  videoPoster: {
    width: 250,
    height: 165,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    backgroundColor: colors.navyDeep,
  },
  video: {
    width: 250,
    height: 185,
    borderRadius: radii.md,
    backgroundColor: colors.navyDeep,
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

import Ionicons from "@expo/vector-icons/Ionicons";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { colors, spacing, type } from "@/constants/theme";
import { useSaveChatMedia } from "@/hooks/use-save-chat-media";
import { useTranslation } from "@/i18n/use-translation";
import { downloadChatAttachment } from "@/services/chat-media-save";

function routeValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function ChatVideoScreen() {
  const params = useLocalSearchParams<{
    id?: string;
    attachmentId?: string;
    contentType?: string;
    fileName?: string;
  }>();
  const chatId = routeValue(params.id);
  const attachmentId = routeValue(params.attachmentId);
  const routeContentType = routeValue(params.contentType);
  const contentType =
    routeContentType === "video/quicktime"
      ? "video/quicktime"
      : "video/mp4";
  const fileName = routeValue(params.fileName) || `${attachmentId}.mp4`;
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loading, setLoading] = useState(Boolean(chatId && attachmentId));
  const [attempt, setAttempt] = useState(0);

  /*
   * expo-video delegates network work to the platform player. On Android that
   * player does not reliably preserve our bearer header through every range
   * request. Downloading through the authenticated app client first gives the
   * player an ordinary local file and also lets the existing token-refresh
   * retry handle expired sessions.
  */
  useEffect(() => {
    if (!chatId || !attachmentId) return;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setLocalUri(null);
      setLoadError(null);
      setLoading(true);
      try {
        const file = await downloadChatAttachment(chatId, {
          id: attachmentId,
          fileName,
          contentType,
        });
        if (active) setLocalUri(file.uri);
      } catch (error) {
        if (active) setLoadError(error);
      } finally {
        if (active) setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [attachmentId, attempt, chatId, contentType, fileName]);

  const source = useMemo(
    () => localUri,
    [localUri],
  );
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
    instance.play();
  });
  const { t } = useTranslation();
  const { saveMedia, saving } = useSaveChatMedia();

  const content =
    chatId && attachmentId ? (
      source ? (
        <VideoView
          accessibilityLabel={t("Video")}
          contentFit="contain"
          fullscreenOptions={{ enable: true }}
          nativeControls
          player={player}
          style={StyleSheet.absoluteFill}
          surfaceType="textureView"
        />
      ) : loading ? (
        <ActivityIndicator color={colors.white} size="large" />
      ) : (
        <View style={styles.unavailable}>
          <Ionicons color={colors.onDarkSoft} name="warning-outline" size={42} />
          <Text style={styles.unavailableText}>
            {loadError instanceof Error ? loadError.message : t("Please try again.")}
          </Text>
          <Pressable
            accessibilityLabel={t("Retry")}
            accessibilityRole="button"
            onPress={() => setAttempt((current) => current + 1)}
            style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          >
            <Ionicons color={colors.white} name="refresh" size={20} />
            <Text style={styles.retryText}>{t("Retry")}</Text>
          </Pressable>
        </View>
      )
    ) : (
      <View style={styles.unavailable}>
        <Ionicons color={colors.onDarkSoft} name="videocam-outline" size={42} />
        <Text style={styles.unavailableText}>{t("Video")}</Text>
      </View>
    );

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar hidden />
      {content}
      <SafeAreaView pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <View pointerEvents="box-none" style={styles.controls}>
          <Pressable
            accessibilityLabel={t("Close")}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.back()}
            style={({ pressed }) => [
              styles.closeButton,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons color={colors.white} name="close" size={26} />
          </Pressable>
          {chatId && attachmentId ? (
            <Pressable
              accessibilityLabel={t("Save video")}
              accessibilityRole="button"
              disabled={saving}
              hitSlop={8}
              onPress={() =>
                void saveMedia(chatId, [
                  {
                    id: attachmentId,
                    kind: "video",
                    contentType,
                    fileName,
                  },
                ])
              }
              style={({ pressed }) => [
                styles.closeButton,
                (pressed || saving) && styles.pressed,
              ]}
            >
              {saving ? (
                <ActivityIndicator color={colors.white} size="small" />
              ) : (
                <Ionicons
                  color={colors.white}
                  name="download-outline"
                  size={24}
                />
              )}
            </Pressable>
          ) : null}
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#000000",
  },
  controls: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.58)",
  },
  unavailable: { alignItems: "center", gap: spacing.sm },
  unavailableText: { ...type.body, color: colors.onDarkSoft },
  retryButton: {
    minHeight: 42,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: 21,
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  retryText: { ...type.callout, color: colors.white, fontWeight: "700" },
  pressed: { opacity: 0.72 },
});

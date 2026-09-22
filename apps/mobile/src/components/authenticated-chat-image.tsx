import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { colors, type } from "@/constants/theme";
import { chatImageKey } from "@/services/chat-image-cache";
import { chatImageLoader, invalidateChatImage } from "@/services/chat-image-loader";
import { getSessionGeneration } from "@/services/token-storage";
import { useAuthStore } from "@/stores/auth-store";

/**
 * Downloads an authenticated chat photo into the app's private cache, then gives the
 * image renderer a local URI. This keeps bearer-header handling in the same retrying API
 * path used by "Save photo" instead of depending on Android's native image request.
 */
export function AuthenticatedChatImage({
  accessibilityLabel,
  attachmentId,
  chatId,
  contentFit = "cover",
  preview = false,
  style,
}: {
  accessibilityLabel: string;
  attachmentId: string;
  chatId: string;
  contentFit?: "contain" | "cover";
  preview?: boolean;
  style: StyleProp<ViewStyle>;
}) {
  const accountId = useAuthStore((state) => state.user?.id);
  const generation = getSessionGeneration();
  const request = useMemo(() => ({
    accountId: accountId ?? "", chatId, attachmentId, generation, preview,
  }), [accountId, chatId, attachmentId, generation, preview]);
  const key = `${generation}:${chatImageKey(request)}`;
  const [result, setResult] = useState<{ key: string; uri?: string; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = result?.key === key ? result : null;
  const localUri = accountId && !current?.error ? current?.uri ?? chatImageLoader.read(request) : null;
  const error = current?.error;

  useEffect(() => {
    let active = true;
    if (!accountId) return;
    void chatImageLoader.load(request)
      .then((uri) => {
        if (!active) return;
        setResult({ key, uri });
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setResult({ key, error: reason instanceof Error
            ? reason.message.slice(0, 120)
            : "Image download failed" });
      });
    return () => {
      active = false;
    };
  }, [accountId, attempt, key, request]);

  return (
    <View style={style}>
      {localUri ? (
        <Image
          accessibilityLabel={accessibilityLabel}
          cachePolicy="memory"
          contentFit={contentFit}
          recyclingKey={key}
          onError={() => {
            invalidateChatImage(request);
            setResult({ key, error: "Image could not be displayed" });
          }}
          source={localUri}
          style={styles.image}
          transition={0}
        />
      ) : error ? (
        <Pressable
          accessibilityLabel={`${accessibilityLabel}. ${error}`}
          accessibilityRole="button"
          onPress={() => {
            setResult(null);
            setAttempt((current) => current + 1);
          }}
          style={styles.status}
        >
          <Text numberOfLines={3} style={styles.errorText}>
            {error}
          </Text>
          <Text style={styles.retryText}>Tap to retry</Text>
        </Pressable>
      ) : (
        <View style={styles.status}>
          <ActivityIndicator color={colors.primary} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  image: { ...StyleSheet.absoluteFill },
  status: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    padding: 12,
  },
  errorText: { ...type.caption, color: colors.danger, textAlign: "center" },
  retryText: { ...type.caption, color: colors.primary, fontWeight: "700" },
});

import { Image } from "expo-image";
import { useEffect, useState } from "react";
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
import { authorizedFetch } from "@/services/api";
import { chatAttachmentContentPath } from "@/services/chat-api";
import { chatAttachmentDownloadDestination } from "@/services/chat-media-cache";

async function cacheChatImage(chatId: string, attachmentId: string): Promise<string> {
  const destination = chatAttachmentDownloadDestination({
    id: attachmentId,
    fileName: `${attachmentId}.jpg`,
    contentType: "image/jpeg",
  });
  try {
    const response = await authorizedFetch(
      chatAttachmentContentPath(chatId, attachmentId),
      {},
      true,
      120_000,
    );
    if (!response.ok) throw new Error(`Image request failed (${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength) throw new Error("Image response was empty");
    destination.write(bytes);
    return destination.uri;
  } catch (error) {
    try {
      if (destination.exists) destination.delete();
    } catch {
      // Partial cache cleanup is best effort.
    }
    throw error;
  }
}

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
  style,
}: {
  accessibilityLabel: string;
  attachmentId: string;
  chatId: string;
  contentFit?: "contain" | "cover";
  style: StyleProp<ViewStyle>;
}) {
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void cacheChatImage(chatId, attachmentId)
      .then((uri) => {
        if (!active) return;
        setError(null);
        setLocalUri(uri);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(
          reason instanceof Error
            ? reason.message.slice(0, 120)
            : "Image download failed",
        );
      });
    return () => {
      active = false;
    };
  }, [attachmentId, attempt, chatId]);

  return (
    <View style={style}>
      {localUri ? (
        <Image
          accessibilityLabel={accessibilityLabel}
          cachePolicy="memory-disk"
          contentFit={contentFit}
          recyclingKey={`chat:${chatId}:${attachmentId}`}
          source={localUri}
          style={styles.image}
          transition={0}
        />
      ) : error ? (
        <Pressable
          accessibilityLabel={`${accessibilityLabel}. ${error}`}
          accessibilityRole="button"
          onPress={() => {
            setError(null);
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

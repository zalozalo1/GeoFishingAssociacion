import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ImageStyle, StyleProp } from "react-native";

import { apiUrl, refreshAccessTokenNow } from "@/services/api";
import { chatAttachmentContentPath } from "@/services/chat-api";
import {
  getAccessTokenSnapshot,
  subscribeToAccessToken,
} from "@/services/token-storage";

function useBearerToken(): string | null {
  return useSyncExternalStore(
    subscribeToAccessToken,
    getAccessTokenSnapshot,
    getAccessTokenSnapshot,
  );
}

/**
 * An authenticated chat photo that can be reused by a message thumbnail and the
 * full-screen viewer without exposing a short-lived bearer token to route params.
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
  style: StyleProp<ImageStyle>;
}) {
  const token = useBearerToken();
  const recovered = useRef(false);

  useEffect(() => {
    recovered.current = false;
  }, [attachmentId]);

  const source = useMemo(
    () =>
      token
        ? {
            uri: apiUrl(chatAttachmentContentPath(chatId, attachmentId)),
            headers: { Authorization: `Bearer ${token}` },
            cacheKey: `chat:${chatId}:${attachmentId}`,
          }
        : null,
    [attachmentId, chatId, token],
  );

  return (
    <Image
      accessibilityLabel={accessibilityLabel}
      cachePolicy="memory-disk"
      contentFit={contentFit}
      onError={() => {
        if (recovered.current) return;
        recovered.current = true;
        void refreshAccessTokenNow();
      }}
      recyclingKey={`chat:${chatId}:${attachmentId}`}
      source={source}
      style={style}
      transition={140}
    />
  );
}

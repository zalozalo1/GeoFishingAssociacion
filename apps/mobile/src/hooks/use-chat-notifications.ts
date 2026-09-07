import NetInfo from "@react-native-community/netinfo";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect } from "react";
import { AppState } from "react-native";

import { catchUpChatEvents, chatKeys } from "@/hooks/use-chats";
import { createPushRegistrationController } from "@/services/chat-notification-runtime";
import {
  configureChatNotificationPresentation,
  listenForChatNotificationRoutes,
  listenForChatNotifications,
  listenForChatPushTokenChanges,
  registerChatPushNotifications,
} from "@/services/chat-notifications";
import { getCurrentChatRoomId } from "@/services/chat-realtime";
import { getSessionGeneration } from "@/services/token-storage";

/** Registration and delivery stay independent from sign-in and follow the active session. */
export function useChatNotifications(activeUserId: string | null): void {
  const client = useQueryClient();
  useEffect(() => {
    configureChatNotificationPresentation();
    if (!activeUserId) return;
    const generation = getSessionGeneration();
    let online = true;
    let foreground = AppState.currentState === "active";
    const registration = createPushRegistrationController(
      () => registerChatPushNotifications(generation),
      () =>
        console.warn(
          "Chat push registration failed; retrying when connected and active",
        ),
    );
    registration.setEnabled(online && foreground);
    const refreshChat = (chatId: string) => {
      void client.invalidateQueries({ queryKey: chatKeys.lists });
      void client.invalidateQueries({ queryKey: chatKeys.detail(chatId) });
      if (getCurrentChatRoomId() === chatId)
        void catchUpChatEvents(client, chatId).catch(() => undefined);
    };
    const stopReceived = listenForChatNotifications(refreshChat);
    const stopResponses = listenForChatNotificationRoutes((route) => {
      refreshChat(route.params.id);
      router.push(route);
    });
    const stopTokenChanges = listenForChatPushTokenChanges(() =>
      registration.request(),
    );
    const stopNetwork = NetInfo.addEventListener((state) => {
      online = Boolean(
        state.isConnected && state.isInternetReachable !== false,
      );
      registration.setEnabled(online && foreground);
    });
    const stopAppState = AppState.addEventListener("change", (state) => {
      foreground = state === "active";
      registration.setEnabled(online && foreground);
    });
    return () => {
      registration.stop();
      stopReceived();
      stopResponses();
      stopTokenChanges();
      stopNetwork();
      stopAppState.remove();
    };
  }, [activeUserId, client]);
}

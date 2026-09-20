import NetInfo from "@react-native-community/netinfo";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect } from "react";
import { AppState } from "react-native";

import { catchUpChatEvents, chatKeys } from "@/hooks/use-chats";
import { invalidateNotifications } from "@/hooks/use-notifications";
import { socialKeys } from "@/hooks/use-social";
import { tripKeys } from "@/hooks/use-trips";
import { createPushRegistrationController } from "@/services/chat-notification-runtime";
import {
  configureChatNotificationPresentation,
  listenForChatNotificationRoutes,
  listenForChatNotifications,
  listenForChatPushTokenChanges,
  registerChatPushNotifications,
  setApplicationNotificationBadge,
} from "@/services/chat-notifications";
import type { NotificationRoute } from "@/services/chat-notification-route";
import { getCurrentChatRoomId } from "@/services/chat-realtime";
import { markNotificationRead } from "@/services/notifications-api";
import { getSessionGeneration } from "@/services/token-storage";

/** Registration and delivery stay independent from sign-in and follow the active session. */
export function useNotifications(activeUserId: string | null): void {
  const client = useQueryClient();
  useEffect(() => {
    configureChatNotificationPresentation();
    if (!activeUserId) {
      setApplicationNotificationBadge(0);
      return;
    }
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
    const refreshNotification = (route: NotificationRoute) => {
      if (route.kind === "chat") {
        refreshChat(route.chatId);
        return;
      }
      invalidateNotifications(client);
      void client.invalidateQueries({ queryKey: tripKeys.detail(route.params.id) });
      void client.invalidateQueries({ queryKey: tripKeys.pagesRoot });
      if (route.params.comments) {
        void client.invalidateQueries({ queryKey: socialKeys.comments(route.params.id) });
      }
    };
    const stopReceived = listenForChatNotifications(refreshNotification);
    const stopResponses = listenForChatNotificationRoutes((route) => {
      refreshNotification(route);
      if (route.notificationId) {
        void markNotificationRead(route.notificationId)
          .then(() => invalidateNotifications(client))
          .catch(() => undefined);
      }
      router.push({ pathname: route.pathname, params: route.params } as never);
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

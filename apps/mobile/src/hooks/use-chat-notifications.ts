import { router } from "expo-router";
import { useEffect } from "react";

import {
  configureChatNotificationPresentation,
  listenForChatNotificationRoutes,
  listenForChatPushTokenChanges,
  registerChatPushNotifications,
} from "@/services/chat-notifications";

/** Register only for an authenticated account; denial never interrupts application startup. */
export function useChatNotifications(activeUserId: string | null): void {
  useEffect(() => {
    configureChatNotificationPresentation();
    if (!activeUserId) return;
    let stopped = false;
    const register = () => {
      if (!stopped) void registerChatPushNotifications().catch(() => undefined);
    };
    register();
    const stopResponses = listenForChatNotificationRoutes((route) =>
      router.push(route),
    );
    const stopTokenChanges = listenForChatPushTokenChanges(register);
    return () => {
      stopped = true;
      stopResponses();
      stopTokenChanges();
    };
  }, [activeUserId]);
}

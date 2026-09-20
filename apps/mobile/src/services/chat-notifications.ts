import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { isRunningInExpoGo } from "expo";
import { AppState, Platform } from "react-native";

import { registerChatPushDevice, unregisterChatPushDevice } from "./chat-api";
import {
  shouldPresentChatNotification,
  supportsRemoteChatNotifications,
  withPushTokenTimeout,
} from "./chat-notification-runtime";
import { assertSessionGeneration, getSessionGeneration } from "./token-storage";
import {
  parseNotificationRoute,
  type NotificationRoute,
} from "./chat-notification-route";
import { getCurrentChatRoomId } from "./chat-realtime";

type NotificationsModule = typeof import("expo-notifications");
type NotificationPermissionsStatus =
  import("expo-notifications").NotificationPermissionsStatus;
type NotificationResponse = import("expo-notifications").NotificationResponse;
type NotificationSubscription = { remove: () => void };

const DEVICE_ID_KEY = "@geofishing/chat-push-device-id/v1";
export const CHAT_NOTIFICATION_CHANNEL = "chat-messages";
export const ACTIVITY_NOTIFICATION_CHANNEL = "activity";

let presentationConfigured = false;
let notificationsPromise: Promise<NotificationsModule | null> | null = null;

function remoteNotificationsAvailable(): boolean {
  return supportsRemoteChatNotifications(Platform.OS, isRunningInExpoGo());
}

/**
 * `expo-notifications` throws when remote-push APIs are touched in Expo Go on Android.
 * Keep it out of route-module evaluation and load it only in a native app build.
 */
function loadNotifications(): Promise<NotificationsModule | null> {
  if (!remoteNotificationsAvailable()) return Promise.resolve(null);
  notificationsPromise ??= import("expo-notifications").catch((error) => {
    notificationsPromise = null;
    throw error;
  });
  return notificationsPromise;
}

/**
 * Foreground messages still surface unless the member is already looking at that room.
 * Background presentation remains the operating system's responsibility.
 */
export function configureChatNotificationPresentation(): void {
  if (presentationConfigured || !remoteNotificationsAvailable()) return;
  presentationConfigured = true;
  void loadNotifications()
    .then((Notifications) => {
      if (!Notifications) {
        presentationConfigured = false;
        return;
      }
      Notifications.setNotificationHandler({
        handleNotification: async (notification) => {
          const route = parseNotificationRoute(
            notification.request.content.data,
          );
          const show = shouldPresentChatNotification(
            route?.chatId ?? null,
            getCurrentChatRoomId(),
            AppState.currentState,
          );
          return {
            shouldShowBanner: show,
            shouldShowList: show,
            shouldPlaySound: show,
            shouldSetBadge: true,
          };
        },
      });
    })
    .catch(() => {
      presentationConfigured = false;
    });
}

async function deviceId(): Promise<string> {
  const existing = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (existing) return existing;
  const created = Crypto.randomUUID();
  await AsyncStorage.setItem(DEVICE_ID_KEY, created);
  return created;
}

function notificationPermissionGranted(
  Notifications: NotificationsModule,
  permission: NotificationPermissionsStatus,
): boolean {
  return (
    permission.granted ||
    permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  );
}

function easProjectId(): string | null {
  const extra = Constants.expoConfig?.extra as
    { eas?: { projectId?: unknown } } | undefined;
  const configured = extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  return typeof configured === "string" && configured ? configured : null;
}

/** Permission denial and simulator limitations are valid outcomes, not session errors. */
export async function registerChatPushNotifications(
  generation = getSessionGeneration(),
): Promise<boolean> {
  assertSessionGeneration(generation);
  const platform = Platform.OS;
  if (platform !== "android" && platform !== "ios") return false;
  const Notifications = await loadNotifications();
  assertSessionGeneration(generation);
  if (!Notifications) return false;
  configureChatNotificationPresentation();
  if (platform === "android") {
    await Notifications.setNotificationChannelAsync(CHAT_NOTIFICATION_CHANNEL, {
      name: "Chat messages",
      description: "New direct, group, and community chat messages",
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      vibrationPattern: [0, 200, 120, 200],
      lightColor: "#0A7570",
      showBadge: true,
    });
    await Notifications.setNotificationChannelAsync(ACTIVITY_NOTIFICATION_CHANNEL, {
      name: "Activity",
      description: "Reactions, comments, and replies to your fishing journal",
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      vibrationPattern: [0, 180],
      lightColor: "#0A7570",
      showBadge: true,
    });
  }

  let permission = await Notifications.getPermissionsAsync();
  if (!notificationPermissionGranted(Notifications, permission))
    permission = await Notifications.requestPermissionsAsync();
  assertSessionGeneration(generation);
  if (!notificationPermissionGranted(Notifications, permission)) return false;

  const projectId = easProjectId();
  if (!projectId) throw new Error("Chat push requires an EAS project ID");
  const pushToken = await withPushTokenTimeout(
    Notifications.getExpoPushTokenAsync({ projectId }),
  );
  assertSessionGeneration(generation);
  const registrationDeviceId = await deviceId();
  assertSessionGeneration(generation);
  await registerChatPushDevice(
    {
      deviceId: registrationDeviceId,
      platform,
      providerToken: pushToken.data,
    },
    generation,
  );
  return true;
}

/** Remove this installation from the current account before its bearer session is cleared. */
export async function unregisterCurrentChatPushDevice(): Promise<void> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return;
  const registeredDeviceId = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (!registeredDeviceId) return;
  await unregisterChatPushDevice(registeredDeviceId);
}

export async function getCurrentChatPushDeviceId(): Promise<string | null> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;
  return AsyncStorage.getItem(DEVICE_ID_KEY);
}

function routeFromResponse(
  Notifications: NotificationsModule,
  response: NotificationResponse,
): NotificationRoute | null {
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER)
    return null;
  return parseNotificationRoute(response.notification.request.content.data);
}

/** Handles both a cold-start notification and taps received while the app is alive. */
export function listenForChatNotificationRoutes(
  onRoute: (route: NotificationRoute) => void,
): () => void {
  let stopped = false;
  let lastIdentifier: string | null = null;
  let responseSubscription: NotificationSubscription | null = null;
  void loadNotifications()
    .then((Notifications) => {
      if (!Notifications || stopped) return;
      const handle = (response: NotificationResponse | null) => {
        if (!response || stopped) return;
        const identifier = response.notification.request.identifier;
        if (identifier === lastIdentifier) return;
        const route = routeFromResponse(Notifications, response);
        if (!route) return;
        lastIdentifier = identifier;
        onRoute(route);
        void Notifications.clearLastNotificationResponse();
      };

      responseSubscription =
        Notifications.addNotificationResponseReceivedListener(handle);
      void Notifications.getLastNotificationResponseAsync()
        .then(handle)
        .catch(() => undefined);
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    responseSubscription?.remove();
  };
}

/** A native token rollover may invalidate the associated Expo token, so resolve it again. */
export function listenForChatPushTokenChanges(
  onChange: () => void,
): () => void {
  let stopped = false;
  let subscription: NotificationSubscription | null = null;
  void loadNotifications()
    .then((Notifications) => {
      if (!Notifications || stopped) return;
      subscription = Notifications.addPushTokenListener(onChange);
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    subscription?.remove();
  };
}

/** Receiving a banner must update unread badges/previews even outside the chat tab. */
export function listenForChatNotifications(
  onNotification: (route: NotificationRoute) => void,
): () => void {
  let stopped = false;
  let subscription: NotificationSubscription | null = null;
  void loadNotifications()
    .then((Notifications) => {
      if (!Notifications || stopped) return;
      subscription = Notifications.addNotificationReceivedListener(
        (notification) => {
          const route = parseNotificationRoute(
            notification.request.content.data,
          );
          if (route && !stopped) onNotification(route);
        },
      );
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    subscription?.remove();
  };
}

/** Keep the OS badge aligned with the server-backed unread state while the app is active. */
export function setApplicationNotificationBadge(count: number): void {
  void loadNotifications()
    .then((Notifications) => Notifications?.setBadgeCountAsync(Math.max(0, count)))
    .catch(() => undefined);
}

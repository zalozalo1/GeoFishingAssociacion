export interface ChatNotificationRoute {
  kind: "chat";
  pathname: "/chat/[id]";
  params: { id: string };
  chatId: string;
  notificationId: null;
}

export interface ActivityNotificationRoute {
  kind: "activity";
  pathname: "/trip/[id]";
  params: { id: string; comments?: "1" };
  chatId: null;
  notificationId: number;
}

export type NotificationRoute = ChatNotificationRoute | ActivityNotificationRoute;

const CHAT_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accept only an explicit chat id; notification text is never treated as a route. */
export function parseChatNotificationRoute(
  data: Record<string, unknown> | undefined,
): ChatNotificationRoute | null {
  if (!data) return null;
  const raw = data.chat_id ?? data.chatId;
  if (typeof raw !== "string") return null;
  const id = raw.trim().toLowerCase();
  if (!CHAT_UUID.test(id)) return null;
  return {
    kind: "chat",
    pathname: "/chat/[id]",
    params: { id },
    chatId: id,
    notificationId: null,
  };
}

const ACTIVITY_TYPES = new Set(["trip.reaction", "trip.comment", "comment.reply"]);

/** Route only the small, typed payload contract emitted by the server. */
export function parseNotificationRoute(
  data: Record<string, unknown> | undefined,
): NotificationRoute | null {
  const chat = parseChatNotificationRoute(data);
  if (chat) return chat;
  if (!data || typeof data.type !== "string" || !ACTIVITY_TYPES.has(data.type)) return null;
  if (typeof data.trip_id !== "string" || !CHAT_UUID.test(data.trip_id.trim())) return null;
  if (typeof data.notification_id !== "string" || !/^[1-9]\d*$/.test(data.notification_id)) {
    return null;
  }
  const notificationId = Number(data.notification_id);
  if (!Number.isSafeInteger(notificationId)) return null;
  const id = data.trip_id.trim().toLowerCase();
  const comments = data.type === "trip.comment" || data.type === "comment.reply";
  return {
    kind: "activity",
    pathname: "/trip/[id]",
    params: comments ? { id, comments: "1" } : { id },
    chatId: null,
    notificationId,
  };
}

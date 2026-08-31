export interface ChatNotificationRoute {
  pathname: "/chat/[id]";
  params: { id: string };
}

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
  return { pathname: "/chat/[id]", params: { id } };
}

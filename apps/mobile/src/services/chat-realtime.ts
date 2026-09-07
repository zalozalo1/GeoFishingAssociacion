import NetInfo from "@react-native-community/netinfo";
import { AppState, type AppStateStatus } from "react-native";

import { createChatSocketTicket } from "./chat-api";
import { reconnectDelayMs, type RealtimePhase } from "./chat-state";
import {
  assertSessionGeneration,
  getSessionGeneration,
  subscribeToSessionIdentity,
} from "./token-storage";

interface SocketSignal {
  type: "event.available" | "typing";
  user_id?: string;
  display_name?: string;
  is_typing?: boolean;
}

export interface ChatRealtimeOptions {
  chatId: string;
  onEventAvailable: () => void;
  onTyping: (userId: string, isTyping: boolean, displayName?: string) => void;
  onPhase?: (phase: RealtimePhase) => void;
}

export interface ChatRealtimeConnection {
  sendTyping: (isTyping: boolean) => void;
  disconnect: () => void;
}

let active: { chatId: string; disconnect: () => void } | null = null;
let currentRoomId: string | null = null;

export function getCurrentChatRoomId(): string | null {
  return AppState.currentState === "active" ? currentRoomId : null;
}

function parseSignal(raw: unknown): SocketSignal | null {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value.type === "event.available") return { type: "event.available" };
    if (
      value.type === "typing" &&
      typeof value.user_id === "string" &&
      typeof value.is_typing === "boolean"
    ) {
      return {
        type: "typing",
        user_id: value.user_id,
        display_name:
          typeof value.display_name === "string"
            ? value.display_name
            : undefined,
        is_typing: value.is_typing,
      };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Own the app's single room socket. Frames are deliberately only signals: message data is
 * fetched through the ordered REST event stream by `onEventAvailable`.
 */
export function connectChatRealtime(
  options: ChatRealtimeOptions,
): ChatRealtimeConnection {
  active?.disconnect();
  const generation = getSessionGeneration();
  let socket: WebSocket | null = null;
  let stopped = false;
  let online = true;
  let foreground = AppState.currentState === "active";
  let attempt = 0;
  let openEpoch = 0;
  let opening = false;
  let pollingOnly = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let connectionTimer: ReturnType<typeof setTimeout> | null = null;
  let lastFallbackAt = 0;
  let lastTypingSent = 0;
  let lastTypingValue = false;
  const fallbackTimer = setInterval(() => {
    if (
      !stopped &&
      online &&
      foreground &&
      (socket?.readyState !== WebSocket.OPEN ||
        Date.now() - lastFallbackAt >= 30_000)
    ) {
      lastFallbackAt = Date.now();
      options.onEventAvailable();
    }
  }, 10_000);
  currentRoomId = options.chatId;

  const clearTimers = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  };

  const closeSocket = () => {
    if (connectionTimer) clearTimeout(connectionTimer);
    connectionTimer = null;
    openEpoch += 1;
    opening = false;
    const current = socket;
    socket = null;
    if (current) {
      current.onopen = null;
      current.onmessage = null;
      current.onerror = null;
      current.onclose = null;
      current.close();
    }
  };

  const scheduleConnect = () => {
    if (stopped || !online || !foreground || retryTimer) return;
    options.onPhase?.("waiting");
    const delay = reconnectDelayMs(attempt++);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void open();
    }, delay);
  };

  const open = async () => {
    if (stopped || !online || !foreground || socket || opening || pollingOnly)
      return;
    const epoch = openEpoch;
    opening = true;
    options.onPhase?.("connecting");
    try {
      const ticket = await createChatSocketTicket(options.chatId);
      assertSessionGeneration(generation);
      if (stopped || !online || !foreground || epoch !== openEpoch || socket)
        return;
      if (!ticket.realtimeAvailable) {
        pollingOnly = true;
        attempt = 0;
        clearTimers();
        options.onPhase?.("idle");
        options.onEventAvailable();
        return;
      }
      const next = new WebSocket(ticket.socketUrl, [
        "geofishing-chat-v1",
        `ticket.${ticket.ticket}`,
      ]);
      socket = next;
      connectionTimer = setTimeout(() => {
        if (socket !== next || next.readyState === WebSocket.OPEN) return;
        closeSocket();
        scheduleConnect();
      }, 10_000);
      next.onopen = () => {
        if (socket !== next) return;
        if (connectionTimer) clearTimeout(connectionTimer);
        connectionTimer = null;
        attempt = 0;
        options.onPhase?.("open");
        // The event that expired the previous server-side socket is intentionally not
        // delivered to it. Every newly opened socket therefore performs REST catch-up.
        options.onEventAvailable();
      };
      next.onmessage = (event) => {
        if (socket !== next) return;
        const signal = parseSignal(event.data);
        if (signal?.type === "event.available") options.onEventAvailable();
        else if (signal?.type === "typing" && signal.user_id) {
          options.onTyping(
            signal.user_id,
            signal.is_typing === true,
            signal.display_name,
          );
        }
      };
      next.onerror = () => {
        if (socket !== next) return;
        closeSocket();
        scheduleConnect();
      };
      next.onclose = () => {
        if (socket !== next) return;
        if (connectionTimer) clearTimeout(connectionTimer);
        connectionTimer = null;
        socket = null;
        openEpoch += 1;
        scheduleConnect();
      };
    } catch {
      if (epoch === openEpoch) scheduleConnect();
    } finally {
      if (epoch === openEpoch) opening = false;
    }
  };

  const onAppState = (state: AppStateStatus) => {
    foreground = state === "active";
    if (!foreground) {
      clearTimers();
      closeSocket();
      options.onPhase?.("idle");
    } else {
      void open();
      options.onEventAvailable();
    }
  };
  const appStateSubscription = AppState.addEventListener("change", onAppState);
  const networkUnsubscribe = NetInfo.addEventListener((state) => {
    online = Boolean(state.isConnected && state.isInternetReachable !== false);
    if (!online) {
      clearTimers();
      closeSocket();
      options.onPhase?.("waiting");
    } else if (foreground) {
      void open();
      options.onEventAvailable();
    }
  });
  const sessionUnsubscribe = subscribeToSessionIdentity(() => disconnect());

  const disconnect = () => {
    if (stopped) return;
    stopped = true;
    clearTimers();
    clearInterval(fallbackTimer);
    closeSocket();
    appStateSubscription.remove();
    networkUnsubscribe();
    sessionUnsubscribe();
    if (active?.disconnect === disconnect) active = null;
    if (currentRoomId === options.chatId) currentRoomId = null;
    options.onPhase?.("idle");
  };

  const sendTyping = (isTyping: boolean) => {
    const now = Date.now();
    if (isTyping === lastTypingValue && now - lastTypingSent < 2_000) return;
    lastTypingValue = isTyping;
    lastTypingSent = now;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "typing", is_typing: isTyping }));
    }
  };

  active = { chatId: options.chatId, disconnect };
  void open();
  return { sendTyping, disconnect };
}

export function disconnectActiveChatRealtime(): void {
  active?.disconnect();
}

import type {
  ChatEvent,
  ChatMessage,
  ChatMessagePreview,
} from "./chat-contract";
import type { ChatAttachmentDraft } from "./chat-media";

export type PendingMessageStatus = "pending" | "failed";

export interface PendingChatMessage {
  id: string;
  chatId: string;
  body: string | null;
  attachments: ChatAttachmentDraft[];
  replyTo: ChatMessagePreview | null;
  createdAt: string;
  status: PendingMessageStatus;
  error: string | null;
}

export interface EventMergeResult {
  messages: ChatMessage[];
  lastEventSequence: number;
  hasGap: boolean;
  changed: boolean;
}

/** Canonical messages are unique by id and sequence, newest first for an inverted list. */
export function orderAndDedupeMessages(
  messages: readonly ChatMessage[],
): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const message of messages) {
    const current = byId.get(message.id);
    if (!current || message.version >= current.version)
      byId.set(message.id, message);
  }
  const bySequence = new Map<number, ChatMessage>();
  for (const message of byId.values()) {
    const current = bySequence.get(message.messageSequence);
    if (!current || message.version >= current.version)
      bySequence.set(message.messageSequence, message);
  }
  return [...bySequence.values()].sort(
    (left, right) =>
      right.messageSequence - left.messageSequence ||
      right.id.localeCompare(left.id),
  );
}

/**
 * Apply the canonical snapshots returned by the ordered event endpoint.
 *
 * Socket frames never enter here: they only trigger the REST fetch. A gap requests a
 * history resync instead of guessing which message state was skipped.
 */
export function mergeChatEvents(
  currentMessages: readonly ChatMessage[],
  events: readonly ChatEvent[],
  afterEventSequence: number,
): EventMergeResult {
  const unique = new Map<number, ChatEvent>();
  for (const event of events) {
    if (event.eventSequence > afterEventSequence)
      unique.set(event.eventSequence, event);
  }
  const ordered = [...unique.values()].sort(
    (left, right) => left.eventSequence - right.eventSequence,
  );
  let expected = afterEventSequence + 1;
  let hasGap = false;
  for (const event of ordered) {
    if (event.eventSequence !== expected) hasGap = true;
    expected = event.eventSequence + 1;
  }
  if (hasGap) {
    return {
      messages: orderAndDedupeMessages(currentMessages),
      lastEventSequence: afterEventSequence,
      hasGap: true,
      changed: false,
    };
  }

  const snapshots = ordered.flatMap((event) =>
    event.message ? [event.message] : [],
  );
  return {
    messages: orderAndDedupeMessages([...currentMessages, ...snapshots]),
    lastEventSequence: ordered.at(-1)?.eventSequence ?? afterEventSequence,
    hasGap: false,
    changed: snapshots.length > 0,
  };
}

export function createPendingMessage(input: {
  id: string;
  chatId: string;
  body: string | null;
  attachments: ChatAttachmentDraft[];
  replyTo: ChatMessagePreview | null;
  now?: Date;
}): PendingChatMessage {
  return {
    id: input.id,
    chatId: input.chatId,
    body: input.body?.trim() || null,
    attachments: input.attachments,
    replyTo: input.replyTo,
    createdAt: (input.now ?? new Date()).toISOString(),
    status: "pending",
    error: null,
  };
}

export function markPendingFailed(
  message: PendingChatMessage,
  error: unknown,
): PendingChatMessage {
  return {
    ...message,
    status: "failed",
    error: error instanceof Error ? error.message : "Message was not sent",
  };
}

/** Retry keeps the idempotency UUID so a lost acknowledgement cannot duplicate a message. */
export function markPendingRetry(
  message: PendingChatMessage,
): PendingChatMessage {
  return { ...message, status: "pending", error: null };
}

export function reconcilePendingMessages(
  pending: readonly PendingChatMessage[],
  canonical: readonly ChatMessage[],
): PendingChatMessage[] {
  const acknowledged = new Set(canonical.map((message) => message.id));
  return pending.filter((message) => !acknowledged.has(message.id));
}

export function unreadCount(
  latestMessageSequence: number,
  lastReadMessageSequence: number,
): number {
  return Math.max(0, latestMessageSequence - lastReadMessageSequence);
}

export function shouldAdvanceReadReceipt(
  lastReadMessageSequence: number,
  latestMessageSequence: number,
): boolean {
  return latestMessageSequence > lastReadMessageSequence;
}

/** Exponential reconnect delay with bounded symmetric jitter. */
export function reconnectDelayMs(
  attempt: number,
  random = Math.random(),
): number {
  const base = Math.min(30_000, 500 * 2 ** Math.max(0, attempt));
  const jitter = Math.round(
    base * 0.25 * (Math.min(1, Math.max(0, random)) * 2 - 1),
  );
  return Math.max(250, base + jitter);
}

export type RealtimePhase = "idle" | "connecting" | "open" | "waiting";

export interface RealtimeState {
  roomId: string | null;
  phase: RealtimePhase;
  attempt: number;
  generation: number;
}

export function initialRealtimeState(generation = 0): RealtimeState {
  return { roomId: null, phase: "idle", attempt: 0, generation };
}

export function teardownRealtime(
  state: RealtimeState,
  generation = state.generation + 1,
): RealtimeState {
  return { roomId: null, phase: "idle", attempt: 0, generation };
}

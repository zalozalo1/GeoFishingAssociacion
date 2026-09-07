import {
  CHAT_REACTIONS,
  type ChatMessage,
  type ChatReaction,
} from "./chat-contract";

export interface MessageReactionInput {
  messageId: string;
  reaction: ChatReaction | null;
}

/** Overlay local intent without changing the acknowledged message/version. */
export function withViewerMessageReaction(
  message: ChatMessage,
  next: ChatReaction | null,
): ChatMessage {
  const previous = message.viewerReaction;
  if (previous === next || message.unsentAt) return message;
  const counts = new Map(
    message.reactions.map(({ reaction, count }) => [reaction, count]),
  );
  if (previous)
    counts.set(previous, Math.max(0, (counts.get(previous) ?? 0) - 1));
  if (next) counts.set(next, (counts.get(next) ?? 0) + 1);
  return {
    ...message,
    viewerReaction: next,
    reactions: CHAT_REACTIONS.flatMap((reaction) => {
      const count = counts.get(reaction) ?? 0;
      return count > 0 ? [{ reaction, count }] : [];
    }),
  };
}

/** The last queued tap wins visually, including while REST or socket catch-up runs. */
export function overlayPendingReactions(
  messages: ChatMessage[],
  pending: readonly MessageReactionInput[],
): ChatMessage[] {
  if (!pending.length) return messages;
  const latest = new Map(
    pending.map((input) => [input.messageId, input.reaction]),
  );
  return messages.map((message) =>
    latest.has(message.id)
      ? withViewerMessageReaction(message, latest.get(message.id)!)
      : message,
  );
}

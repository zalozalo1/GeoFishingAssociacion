import assert from "node:assert/strict";
import test from "node:test";

import type { ChatEvent, ChatMessage } from "./chat-contract";
import {
  createPendingMessage,
  markPendingRetry,
  mergeChatEvents,
  orderAndDedupeMessages,
  reconcilePendingMessages,
  reconnectDelayMs,
} from "./chat-state";

function message(id: string, sequence: number, version = 1): ChatMessage {
  return {
    id,
    chatId: "room",
    sender: { id: "sender", name: "Sender", avatar: null },
    body: id,
    attachments: [],
    replyTo: null,
    messageSequence: sequence,
    version,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    unsentAt: null,
    reactions: [],
    viewerReaction: null,
    seenByUserIds: [],
  };
}

function event(sequence: number, snapshot: ChatMessage | null): ChatEvent {
  return {
    eventSequence: sequence,
    type: snapshot ? "message.updated" : "chat.read.updated",
    message: snapshot,
    chat: null,
    occurredAt: "2026-01-01T00:00:00.000Z",
  };
}

test("canonical chat messages stay newest-first and adopt the latest version once", () => {
  assert.deepEqual(
    orderAndDedupeMessages([
      message("old", 1),
      message("new", 2),
      message("old", 1, 2),
    ]).map(({ id, version }) => [id, version]),
    [
      ["new", 1],
      ["old", 2],
    ],
  );
});

test("ordered events merge snapshots but refuse to guess across a sequence gap", () => {
  const merged = mergeChatEvents(
    [message("one", 1)],
    [event(4, message("two", 2))],
    3,
  );
  assert.equal(merged.hasGap, false);
  assert.equal(merged.lastEventSequence, 4);
  assert.deepEqual(
    merged.messages.map(({ id }) => id),
    ["two", "one"],
  );

  const gap = mergeChatEvents(
    merged.messages,
    [event(6, message("three", 3))],
    4,
  );
  assert.equal(gap.hasGap, true);
  assert.equal(gap.lastEventSequence, 4);
  assert.deepEqual(
    gap.messages.map(({ id }) => id),
    ["two", "one"],
  );
});

test("manual retry keeps one idempotency id and acknowledgement removes the pending bubble", () => {
  const pending = createPendingMessage({
    id: "stable-id",
    chatId: "room",
    body: " hello ",
    attachments: [],
    replyTo: null,
    now: new Date("2026-01-01T00:00:00.000Z"),
  });
  assert.equal(pending.body, "hello");
  assert.equal(
    markPendingRetry({ ...pending, status: "failed" }).id,
    "stable-id",
  );
  assert.deepEqual(
    reconcilePendingMessages([pending], [message("stable-id", 1)]),
    [],
  );
});

test("reconnect backoff stays bounded and includes deterministic jitter", () => {
  assert.equal(reconnectDelayMs(0, 0), 375);
  assert.equal(reconnectDelayMs(0, 1), 625);
  assert.equal(reconnectDelayMs(20, 1), 37_500);
});

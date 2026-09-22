import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { QueryClient } from "@tanstack/react-query";

import { catchUpChatEvents, chatKeys, type ChatMessageData } from "./chat-cache";
import { createChatHistoryPersistence } from "./chat-history";
import type { ChatDetails, ChatMessage } from "./chat-contract";

const message: ChatMessage = {
  id: "m", chatId: "room", sender: { id: "member", name: "Member", avatar: null },
  body: "Hello", attachments: [], replyTo: null, messageSequence: 1, version: 1,
  createdAt: "2026-09-01", updatedAt: "2026-09-01", unsentAt: null,
  reactions: [], viewerReaction: null, seenByUserIds: [],
};
const details: ChatDetails = {
  id: "room", kind: "group", title: "Fishing", members: [], lastMessage: message,
  unreadCount: 0, muted: false, latestMessageSequence: 1, latestEventSequence: 5,
  updatedAt: "2026-09-01", viewerRole: "member", lastReadMessageSequence: 1,
  typingUserIds: [], viewerHasBlockedPeer: false, directInteractionsBlocked: false,
};

function storage() {
  let value: string | null = null;
  return {
    getItem: async () => value,
    setItem: async (_key: string, next: string) => { value = next; },
    removeItem: async () => { value = null; },
  };
}
function setup(t: TestContext, disk = storage()) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  const history = createChatHistoryPersistence(client, disk);
  t.after(() => { history.dispose(); client.clear(); });
  return { client, history, disk };
}
function seed(client: QueryClient, count = 1) {
  client.setQueryData(chatKeys.detail("room"), details);
  client.setQueryData<ChatMessageData>(chatKeys.messages("room"), {
    pages: [{ items: Array.from({ length: count }, (_, i) => ({ ...message, id: `m${count - i}`, messageSequence: count - i })),
      nextBefore: null, latestEventSequence: 5 }], pageParams: [null],
  });
  client.setQueryData(chatKeys.eventCursor("room"), 5);
}

test("restart restores a bounded message page with correct older-history pagination", async (t) => {
  const first = setup(t);
  await first.history.setAccount("member");
  seed(first.client, 60);
  await first.history.flush();
  const restarted = setup(t, first.disk);
  await restarted.history.setAccount("member");
  const page = restarted.client.getQueryData<ChatMessageData>(chatKeys.messages("room"))!.pages[0]!;
  assert.equal(page.items.length, 40);
  assert.equal(page.items[0]!.messageSequence, 60);
  assert.equal(page.nextBefore, 21);
  assert.equal(restarted.client.getQueryData(chatKeys.eventCursor("room")), 5);
  assert.equal(restarted.client.getQueryState(chatKeys.messages("room"))?.isInvalidated, true);
});

test("an unsend while the app was closed replaces the restored message", async (t) => {
  const first = setup(t);
  await first.history.setAccount("member");
  seed(first.client);
  await first.history.flush();
  const restarted = setup(t, first.disk);
  await restarted.history.setAccount("member");
  await catchUpChatEvents(restarted.client, "room", async (_id, after) => {
    assert.equal(after, 5);
    return { latestEventSequence: 6, nextAfter: null, resyncRequired: false, items: [{
      eventSequence: 6, type: "message.unsent", chat: null, occurredAt: "2026-09-02",
      message: { ...message, id: "m1", body: null, version: 2, unsentAt: "2026-09-02" },
    }] };
  });
  const item = restarted.client.getQueryData<ChatMessageData>(chatKeys.messages("room"))!.pages[0]!.items[0]!;
  assert.equal(item.body, null);
  assert.equal(item.version, 2);
});

test("another account cannot restore history and logout removes the persisted snapshot", async (t) => {
  const first = setup(t);
  await first.history.setAccount("member");
  seed(first.client);
  await first.history.flush();
  const other = setup(t, first.disk);
  await other.history.setAccount("other");
  assert.equal(other.client.getQueryData(chatKeys.messages("room")), undefined);
  assert.equal(await first.disk.getItem(), null);
  await first.history.flush();
  await first.history.setAccount(null);
  assert.equal(first.client.getQueryData(chatKeys.messages("room")), undefined);
  assert.equal(await first.disk.getItem(), null);
});

test("restore does not replace messages already returned by the network", async (t) => {
  const first = setup(t);
  await first.history.setAccount("member");
  seed(first.client);
  await first.history.flush();
  const restarted = setup(t, first.disk);
  seed(restarted.client, 2);
  restarted.client.setQueryData(chatKeys.eventCursor("room"), 9);
  await restarted.history.setAccount("member");
  assert.equal(restarted.client.getQueryData<ChatMessageData>(chatKeys.messages("room"))!.pages[0]!.items.length, 2);
  assert.equal(restarted.client.getQueryData(chatKeys.eventCursor("room")), 9);
});

test("invalid and expired snapshots are discarded", async (t) => {
  const { disk, history, client } = setup(t);
  for (const value of ["{broken", JSON.stringify({ version: 1, accountId: "member", savedAt: 0, entries: [] })]) {
    await disk.setItem("ignored", value);
    await history.setAccount("member");
    assert.equal(client.getQueryData(chatKeys.messages("room")), undefined);
    assert.equal(await disk.getItem(), null);
  }
});

test("logout waits behind an in-flight save and removes its late write", async (t) => {
  const disk = storage();
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void;
  const writing = new Promise<void>((resolve) => { started = resolve; });
  const { client, history } = setup(t, {
    ...disk, setItem: async (key, value) => { started(); await blocked; await disk.setItem(key, value); },
  });
  await history.setAccount("member");
  seed(client);
  const save = history.flush();
  await writing;
  const logout = history.setAccount(null);
  release();
  await Promise.all([save, logout]);
  assert.equal(await disk.getItem(), null);
});

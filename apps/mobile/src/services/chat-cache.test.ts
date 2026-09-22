import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

import {
  catchUpChatEvents,
  chatKeys,
  patchCachedMessage,
  removeCachedChat,
  seedChatEventCursor,
  type ChatMessageData,
} from "./chat-cache";
import type { ChatEventPage, ChatMessage } from "./chat-contract";
import { overlayPendingReactions } from "./chat-reactions";

const original: ChatMessage = {
  id: "message",
  chatId: "room",
  sender: { id: "sender", name: "Sender", avatar: null },
  body: "Hello",
  attachments: [],
  replyTo: null,
  messageSequence: 1,
  version: 1,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  unsentAt: null,
  reactions: [],
  viewerReaction: null,
  seenByUserIds: [],
};

function setup(t: TestContext) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  t.after(() => client.clear());
  client.setQueryData<ChatMessageData>(chatKeys.messages("room"), {
    pages: [{ items: [original], nextBefore: null, latestEventSequence: 5 }],
    pageParams: [null],
  });
  return client;
}

function cached(client: QueryClient) {
  return client.getQueryData<ChatMessageData>(chatKeys.messages("room"))!
    .pages[0]!.items;
}

function page(sequence: number, message: ChatMessage): ChatEventPage {
  return {
    items: [
      {
        eventSequence: sequence,
        type: "message.reaction.updated",
        message,
        chat: null,
        occurredAt: original.createdAt,
      },
    ],
    latestEventSequence: sequence,
    nextAfter: null,
    resyncRequired: false,
  };
}

test("empty catch-up polls do not refetch the chat list", async (t) => {
  const client = setup(t);
  const invalidations: unknown[] = [];
  const originalInvalidate = client.invalidateQueries.bind(client);
  client.invalidateQueries = (...args) => { invalidations.push(args[0]); return originalInvalidate(...args); };
  await catchUpChatEvents(client, "room", async () => ({ items: [], latestEventSequence: 5, nextAfter: null, resyncRequired: false }));
  assert.deepEqual(invalidations, []);
});

test("revoked room access removes messages, details, cursor and list previews", (t) => {
  const client = setup(t);
  client.setQueryData(chatKeys.detail("room"), { id: "room" });
  client.setQueryData(chatKeys.eventCursor("room"), 5);
  client.setQueryData(chatKeys.lists, { pages: [{ items: [{ id: "room", unreadCount: 2 }, { id: "other", unreadCount: 1 }], totalUnread: 3, nextCursor: null }], pageParams: [null] });
  removeCachedChat(client, "room");
  assert.equal(client.getQueryData(chatKeys.messages("room")), undefined);
  assert.equal(client.getQueryData(chatKeys.detail("room")), undefined);
  assert.equal(client.getQueryData(chatKeys.eventCursor("room")), undefined);
  assert.deepEqual(client.getQueryData(chatKeys.lists), { pages: [{ items: [{ id: "other", unreadCount: 1 }], totalUnread: 1, nextCursor: null }], pageParams: [null] });
});

test("revoked access clears observed history without recreating and retrying the failed query", (t) => {
  const client = setup(t);
  const observer = new QueryObserver(client, { queryKey: chatKeys.messages("room"), enabled: false });
  const unsubscribe = observer.subscribe(() => undefined);
  t.after(unsubscribe);
  const query = client.getQueryCache().find({ queryKey: chatKeys.messages("room") })!;
  const denied = new Error("Chat not found");
  query.setState({ status: "error", error: denied });
  removeCachedChat(client, "room");
  assert.equal(client.getQueryCache().find({ queryKey: chatKeys.messages("room") }), query);
  assert.equal(observer.getCurrentResult().data, undefined);
  assert.equal(observer.getCurrentResult().error, denied);
});

test("acknowledged reactions and seen receipts replace equal-version cached messages", (t) => {
  const client = setup(t);
  const reacted: ChatMessage = {
    ...original,
    viewerReaction: "love",
    reactions: [{ reaction: "love", count: 1 }],
  };
  patchCachedMessage(client, "room", reacted);
  assert.deepEqual(cached(client), [reacted]);
  patchCachedMessage(client, "room", { ...reacted, seenByUserIds: ["peer"] });
  assert.deepEqual(cached(client)[0]!.seenByUserIds, ["peer"]);
  patchCachedMessage(client, "room", original);
  assert.equal(cached(client)[0]!.viewerReaction, null);
});

test("late lower-version snapshots cannot restore edited or unsent text", (t) => {
  const client = setup(t);
  const unsent = {
    ...original,
    version: 2,
    body: null,
    unsentAt: original.createdAt,
  };
  patchCachedMessage(client, "room", unsent);
  patchCachedMessage(client, "room", original);
  assert.deepEqual(cached(client), [unsent]);
});

test("latest pending reaction stays visible through catch-up and disappears on failure", (t) => {
  const client = setup(t);
  const pending = [
    { messageId: "message", reaction: "love" as const },
    { messageId: "message", reaction: "like" as const },
  ];
  const remote: ChatMessage = {
    ...original,
    reactions: [{ reaction: "love", count: 2 }],
    seenByUserIds: ["peer"],
  };
  patchCachedMessage(client, "room", remote);
  const visible = overlayPendingReactions(cached(client), pending)[0]!;
  assert.equal(visible.viewerReaction, "like");
  assert.deepEqual(visible.reactions, [
    { reaction: "like", count: 1 },
    { reaction: "love", count: 2 },
  ]);
  assert.deepEqual(visible.seenByUserIds, ["peer"]);
  assert.deepEqual(overlayPendingReactions(cached(client), []), [remote]);
  // UI intent never mutates the canonical cache and cannot react to a tombstone.
  assert.deepEqual(cached(client), [remote]);
  assert.equal(
    overlayPendingReactions(
      [{ ...remote, unsentAt: original.createdAt }],
      pending,
    )[0]!.viewerReaction,
    null,
  );
});

test("reaction switches/removals count this viewer exactly once", () => {
  const acknowledged: ChatMessage = {
    ...original,
    viewerReaction: "love",
    reactions: [{ reaction: "love", count: 2 }],
  };
  assert.deepEqual(
    overlayPendingReactions(
      [acknowledged],
      [{ messageId: "message", reaction: "like" }],
    )[0]!.reactions,
    [
      { reaction: "like", count: 1 },
      { reaction: "love", count: 1 },
    ],
  );
  assert.deepEqual(
    overlayPendingReactions(
      [acknowledged],
      [{ messageId: "message", reaction: null }],
    )[0]!.reactions,
    [{ reaction: "love", count: 1 }],
  );
});

test("catch-up starts from the message snapshot watermark, applying equal-version reactions", async (t) => {
  const client = setup(t);
  await catchUpChatEvents(client, "room", async (_id, after) => {
    assert.equal(after, 5);
    return page(6, {
      ...original,
      reactions: [{ reaction: "love", count: 1 }],
    });
  });
  assert.equal(cached(client)[0]!.reactions[0]!.count, 1);
  assert.equal(client.getQueryData(chatKeys.eventCursor("room")), 6);
});

test("signals during catch-up trigger another pass without concurrent event requests", async (t) => {
  const client = setup(t);
  let release!: (value: ChatEventPage) => void;
  let calls = 0;
  const fetchEvents = async (_id: string, after: number) => {
    calls++;
    if (calls === 1)
      return new Promise<ChatEventPage>((resolve) => {
        release = resolve;
      });
    assert.equal(after, 6);
    return page(7, {
      ...original,
      reactions: [{ reaction: "love", count: 2 }],
    });
  };
  const first = catchUpChatEvents(client, "room", fetchEvents);
  assert.equal(catchUpChatEvents(client, "room", fetchEvents), first);
  assert.equal(calls, 1);
  release(page(6, original));
  await first;
  assert.equal(calls, 2);
  assert.equal(cached(client)[0]!.reactions[0]!.count, 2);
});

test("logout discards in-flight events and a new cache gets an independent catch-up", async (t) => {
  const client = setup(t);
  let release!: (value: ChatEventPage) => void;
  const old = catchUpChatEvents(
    client,
    "room",
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  client.clear();
  const newData: ChatMessageData = {
    pages: [{ items: [original], nextBefore: null, latestEventSequence: 10 }],
    pageParams: [null],
  };
  client.setQueryData(chatKeys.messages("room"), newData);
  await catchUpChatEvents(client, "room", async (_id, after) => {
    assert.equal(after, 10);
    return page(11, original);
  });
  release(page(6, { ...original, body: "Previous account" }));
  await old;
  assert.equal(cached(client)[0]!.body, "Hello");
  assert.equal(client.getQueryData(chatKeys.eventCursor("room")), 11);
});

test("failed gap recovery does not advance past events that have not been loaded", async (t) => {
  const client = setup(t);
  seedChatEventCursor(client, "room", 5);
  client.setQueryDefaults(chatKeys.messages("room"), {
    queryFn: async () => {
      throw new Error("offline");
    },
    retry: false,
  });
  const observer = new QueryObserver(client, {
    queryKey: chatKeys.messages("room"),
    enabled: false,
  });
  const stop = observer.subscribe(() => undefined);
  t.after(stop);
  // Enable fetching only when the explicit resync asks for it.
  observer.setOptions({
    queryKey: chatKeys.messages("room"),
    staleTime: Infinity,
    retry: false,
  });
  await assert.rejects(
    catchUpChatEvents(client, "room", async () => page(8, original)),
    /offline/,
  );
  assert.equal(client.getQueryData(chatKeys.eventCursor("room")), 5);
});

test("reopening a cached chat immediately returns messages while refreshing in the background", async (t) => {
  const client = setup(t);
  let release!: (value: ChatMessageData) => void;
  const observer = new QueryObserver<ChatMessageData>(client, {
    queryKey: chatKeys.messages("room"),
    queryFn: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
    staleTime: 0,
  });
  const stop = observer.subscribe(() => undefined);
  t.after(stop);
  assert.equal(observer.getCurrentResult().isPending, false);
  assert.equal(observer.getCurrentResult().isFetching, true);
  assert.equal(
    observer.getCurrentResult().data!.pages[0]!.items[0]!.body,
    "Hello",
  );
  release(client.getQueryData<ChatMessageData>(chatKeys.messages("room"))!);
  await observer.refetch({ cancelRefetch: false });
});

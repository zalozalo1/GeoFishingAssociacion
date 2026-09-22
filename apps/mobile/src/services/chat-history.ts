import type { InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";

import { chatKeys, type ChatMessageData } from "./chat-cache";
import type { ChatDetails, ChatListPage } from "./chat-contract";
import { createSerialExecutor } from "./session-coordinator";

const STORAGE_KEY = "chat-history.v1";
const MAX_AGE = 24 * 60 * 60_000;
const MAX_ROOMS = 8;
const MAX_MESSAGES = 40;
const MAX_LENGTH = 400_000;

interface Storage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}
interface Entry { key: QueryKey; data: unknown; updatedAt: number }
interface Snapshot { version: 1; accountId: string; savedAt: number; entries: Entry[] }

function snapshot(client: QueryClient, accountId: string): Snapshot {
  const entries: Entry[] = [];
  const add = (key: QueryKey, data: unknown) => {
    const state = client.getQueryState(key);
    if (data !== undefined && state?.status === "success") {
      entries.push({ key, data, updatedAt: state.dataUpdatedAt });
    }
  };
  const list = client.getQueryData<InfiniteData<ChatListPage>>(chatKeys.lists);
  if (list?.pages[0]) add(chatKeys.lists, { pages: [list.pages[0]], pageParams: [null] });
  const rooms = client.getQueryCache().findAll({ queryKey: ["chats", "messages"] })
    .filter((query) => query.state.status === "success" && query.state.data !== undefined)
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    .slice(0, MAX_ROOMS);
  for (const room of rooms) {
    const chatId = room.queryKey[2];
    if (typeof chatId !== "string") continue;
    const details = client.getQueryData<ChatDetails>(chatKeys.detail(chatId));
    const data = room.state.data as ChatMessageData;
    const first = data.pages[0];
    if (!first || !details) continue;
    const items = data.pages.flatMap((page) => page.items).slice(0, MAX_MESSAGES);
    const hasOlder = data.pages.reduce((count, page) => count + page.items.length, 0) > items.length
      || data.pages[data.pages.length - 1]?.nextBefore != null;
    add(room.queryKey, {
      pages: [{ ...first, items, nextBefore: hasOlder ? items.at(-1)?.messageSequence ?? null : null }],
      pageParams: [null],
    });
    add(chatKeys.detail(chatId), details);
    // Snapshot and cursor are saved together so edits/unsends during downtime replay.
    add(chatKeys.eventCursor(chatId), client.getQueryData(chatKeys.eventCursor(chatId)) ?? first.latestEventSequence);
  }
  return { version: 1, accountId, savedAt: Date.now(), entries };
}

function validEntry(value: unknown): value is Entry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Entry;
  if (!Array.isArray(entry.key) || entry.key[0] !== "chats" || !Number.isFinite(entry.updatedAt)) return false;
  const kind = entry.key[1];
  if (kind === "event-cursor") return entry.key.length === 3 && typeof entry.key[2] === "string"
    && Number.isSafeInteger(entry.data) && Number(entry.data) >= 0;
  if (!entry.data || typeof entry.data !== "object") return false;
  if (kind === "detail") {
    const details = entry.data as ChatDetails;
    return entry.key.length === 3 && details.id === entry.key[2] && validSummary(details)
      && ["owner", "admin", "member"].includes(details.viewerRole)
      && Number.isSafeInteger(details.lastReadMessageSequence) && Array.isArray(details.typingUserIds);
  }
  if (kind !== "list" && kind !== "messages") return false;
  const data = entry.data as InfiniteData<ChatListPage>;
  return entry.key.length === (kind === "list" ? 2 : 3)
    && Array.isArray(data.pages) && data.pages.length === 1
    && Array.isArray(data.pages[0]?.items) && Array.isArray(data.pageParams)
    && data.pageParams.length === 1 && data.pageParams[0] === null
    && (kind === "list" ? data.pages[0].items.every(validSummary)
      : data.pages[0].items.every((message) => validMessage(message) && message.chatId === entry.key[2]));
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}
function validAuthor(value: unknown): boolean {
  return object(value) && typeof value.id === "string" && typeof value.name === "string";
}
function validMessage(value: unknown): value is import("./chat-contract").ChatMessage {
  return object(value) && typeof value.id === "string" && typeof value.chatId === "string"
    && (value.body === null || typeof value.body === "string") && validAuthor(value.sender)
    && typeof value.createdAt === "string" && typeof value.updatedAt === "string"
    && (value.unsentAt === null || typeof value.unsentAt === "string")
    && Number.isSafeInteger(value.messageSequence) && Number.isSafeInteger(value.version)
    && Array.isArray(value.reactions) && value.reactions.every((item) => object(item) && typeof item.reaction === "string" && typeof item.count === "number")
    && Array.isArray(value.seenByUserIds) && Array.isArray(value.attachments)
    && value.attachments.every((item) => object(item) && typeof item.id === "string" && typeof item.fileName === "string"
      && typeof item.contentType === "string" && typeof item.byteSize === "number" && ["image", "video", "voice", "file"].includes(String(item.kind)))
    && (value.replyTo === null || (object(value.replyTo) && validAuthor(value.replyTo.sender)
      && Array.isArray(value.replyTo.attachments)));
}
function validSummary(value: unknown): boolean {
  return object(value) && typeof value.id === "string" && typeof value.title === "string"
    && ["direct", "group", "community"].includes(String(value.kind))
    && typeof value.updatedAt === "string" && typeof value.unreadCount === "number"
    && Array.isArray(value.members) && value.members.every(validAuthor)
    && (value.lastMessage === null || validMessage(value.lastMessage));
}

/** One bounded private snapshot; serial writes prevent logout racing a delayed save. */
export function createChatHistoryPersistence(client: QueryClient, storage: Storage) {
  const writes = createSerialExecutor();
  let account: string | null = null;
  let epoch = 0;
  let restoring = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelTimer = () => { clearTimeout(timer); timer = undefined; };

  const flush = async () => {
    cancelTimer();
    if (!account || restoring) return;
    const expected = epoch;
    const saved = snapshot(client, account);
    let value = JSON.stringify(saved);
    // Worst-case long messages should not grow storage without bound.
    while (value.length > MAX_LENGTH && saved.entries.length) {
      const last = saved.entries.at(-1)!;
      saved.entries = last.key.length === 3
        ? saved.entries.filter((entry) => entry.key[2] !== last.key[2])
        : saved.entries.slice(0, -1);
      value = JSON.stringify(saved);
    }
    await writes.run(async () => {
      if (expected === epoch) await storage.setItem(STORAGE_KEY, value);
    });
  };
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (!account || restoring || event.query.queryKey[0] !== "chats") return;
    if (event.type !== "removed" && !(event.type === "updated" && (event.action.type === "success"
      || (event.action.type === "setState" && event.query.state.data === undefined)))) return;
    cancelTimer();
    timer = setTimeout(() => { void flush().catch(() => undefined); }, 500);
  });

  return {
    async setAccount(accountId: string | null) {
      cancelTimer();
      const expected = ++epoch;
      if (accountId === null || (account !== null && account !== accountId)) {
        client.removeQueries({ queryKey: chatKeys.root });
      }
      account = accountId;
      restoring = true;
      try {
        await writes.run(async () => {
          if (!accountId) { await storage.removeItem(STORAGE_KEY); return; }
          const raw = await storage.getItem(STORAGE_KEY);
          if (expected !== epoch || !raw) return;
          let saved: Snapshot;
          try { saved = JSON.parse(raw); } catch { await storage.removeItem(STORAGE_KEY); return; }
          if (raw.length > MAX_LENGTH || saved?.version !== 1 || saved.accountId !== accountId
            || !Number.isFinite(saved.savedAt) || Date.now() - saved.savedAt > MAX_AGE
            || saved.savedAt > Date.now() + 60_000 || !Array.isArray(saved.entries)
            || !saved.entries.every(validEntry)) {
            await storage.removeItem(STORAGE_KEY);
            return;
          }
          const existingRooms = new Set(client.getQueryCache()
            .findAll({ queryKey: ["chats", "messages"] })
            .filter((query) => query.state.data !== undefined).map((query) => query.queryKey[2]));
          for (const entry of saved.entries) {
            if (expected !== epoch) return;
            if (entry.key[1] === "event-cursor" && existingRooms.has(entry.key[2])) continue;
            const current = client.getQueryState(entry.key);
            if (current?.data !== undefined) continue;
            // Mark restored data stale; paint it now and verify it with canonical REST.
            client.setQueryData(entry.key, entry.data, { updatedAt: Math.min(entry.updatedAt, Date.now() - 60_000) });
          }
          void client.invalidateQueries({ queryKey: chatKeys.root });
        });
      } finally {
        if (epoch === expected) restoring = false;
      }
    },
    flush,
    dispose() { cancelTimer(); unsubscribe(); epoch += 1; account = null; },
  };
}

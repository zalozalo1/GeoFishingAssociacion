import assert from "node:assert/strict";
import test from "node:test";

import { chatImageKey, createChatImageCache, type ChatImageRequest } from "./chat-image-cache";

const request: ChatImageRequest = { accountId: "member", chatId: "room", attachmentId: "photo", generation: 1 };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("saved images are reused and simultaneous mounts share a download", async () => {
  const files = new Map<string, string>();
  const body = deferred<string>();
  let downloads = 0;
  const cache = createChatImageCache({
    assertSession: () => undefined,
    read: (image) => files.get(chatImageKey(image)) ?? null,
    download: async (image) => {
      downloads++;
      const uri = await body.promise;
      files.set(chatImageKey(image), uri);
      return uri;
    },
  });
  const first = cache.load(request);
  assert.equal(cache.load(request), first);
  body.resolve("file://photo");
  assert.equal(await first, "file://photo");
  assert.equal(await cache.load(request), "file://photo");
  assert.equal(downloads, 1);
  assert.equal(cache.read({ ...request, accountId: "other" }), null);
  assert.equal(cache.read({ ...request, preview: true }), null);
});

test("a failed download can be retried and does not consume the queue forever", async () => {
  let attempts = 0;
  const cache = createChatImageCache({
    assertSession: () => undefined, read: () => null, concurrency: 1,
    download: async () => { if (++attempts === 1) throw new Error("offline"); return "file://retry"; },
  });
  await assert.rejects(cache.load(request), /offline/);
  assert.equal(await cache.load(request), "file://retry");
});

test("downloads are bounded and logout prevents active or queued requests committing", async () => {
  const bodies = [deferred<string>(), deferred<string>()];
  const started: string[] = [];
  const written: string[] = [];
  const signals: AbortSignal[] = [];
  const cache = createChatImageCache({
    assertSession: () => undefined, read: () => null, concurrency: 2,
    download: async (image, signal, assertCurrent) => {
      const body = bodies[started.length]!;
      started.push(image.attachmentId);
      signals.push(signal);
      const uri = await body.promise;
      assertCurrent();
      written.push(uri);
      return uri;
    },
  });
  const results = Promise.allSettled(["a", "b", "c", "d"].map((attachmentId) => cache.load({ ...request, attachmentId })));
  assert.deepEqual(started, ["a", "b"]);
  cache.cancel();
  assert.ok(signals.every((signal) => signal.aborted));
  bodies.forEach((body) => body.resolve("late bytes"));
  assert.ok((await results).every((result) => result.status === "rejected"));
  assert.deepEqual(started, ["a", "b"]);
  assert.deepEqual(written, []);
});

test("a session change during response-body reading cannot write a cached file", async () => {
  const body = deferred<string>();
  let generation = 1;
  let writes = 0;
  const cache = createChatImageCache({
    assertSession: (expected) => { if (expected !== generation) throw new Error("Session changed"); },
    read: () => null,
    download: async (_image, _signal, assertCurrent) => {
      await body.promise;
      assertCurrent();
      writes++;
      return "file://stale";
    },
  });
  const rejected = assert.rejects(cache.load(request), /Session changed/);
  generation++;
  body.resolve("bytes");
  await rejected;
  assert.equal(writes, 0);
});

test("a cancelled stalled body does not block images for the next session", async () => {
  const stalled = deferred<string>();
  const cache = createChatImageCache({
    assertSession: () => undefined, read: () => null, concurrency: 1,
    download: async (image, _signal, assertCurrent) => {
      if (image.generation === 1) await stalled.promise;
      assertCurrent();
      return "file://new-session";
    },
  });
  const cancelled = assert.rejects(cache.load(request), /cancelled/);
  cache.cancel();
  assert.equal(await cache.load({ ...request, generation: 2 }), "file://new-session");
  await cancelled;
  stalled.resolve("old response");
});

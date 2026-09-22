/** The coordinator is independent of Expo so download races can be tested directly. */
export interface ChatImageRequest {
  accountId: string;
  chatId: string;
  attachmentId: string;
  generation: number;
  preview?: boolean;
}

export function chatImageKey(request: ChatImageRequest): string {
  return [request.accountId, request.chatId, request.attachmentId, request.preview ? "preview" : "full"]
    .map(encodeURIComponent).join(":");
}

interface ImageCacheOptions {
  read: (request: ChatImageRequest) => string | null;
  download: (request: ChatImageRequest, signal: AbortSignal, assertCurrent: () => void) => Promise<string>;
  assertSession: (generation: number) => void;
  concurrency?: number;
}

export function createChatImageCache(options: ImageCacheOptions) {
  const concurrency = options.concurrency ?? 3;
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("Invalid image download concurrency");
  const pending = new Map<string, Promise<string>>();
  const queue: { run: () => void; cancel: () => void }[] = [];
  const controllers = new Set<AbortController>();
  let running = 0;
  let epoch = 0;
  const drain = () => {
    while (running < concurrency && queue.length) queue.shift()!.run();
  };

  return {
    read(request: ChatImageRequest): string | null {
      options.assertSession(request.generation);
      return options.read(request);
    },
    load(request: ChatImageRequest): Promise<string> {
      const key = `${request.generation}:${chatImageKey(request)}`;
      const existing = pending.get(key);
      if (existing) return existing;
      const startEpoch = epoch;
      const assertCurrent = () => {
        options.assertSession(request.generation);
        if (epoch !== startEpoch) throw new Error("Image request cancelled");
      };
      const work = new Promise<string>((resolve, reject) => {
        const run = () => {
          running += 1;
          const controller = new AbortController();
          controllers.add(controller);
          let onAbort!: () => void;
          const cancelled = new Promise<never>((_resolve, reject) => {
            onAbort = () => reject(new Error("Image request cancelled"));
            controller.signal.addEventListener("abort", onAbort, { once: true });
          });
          const download = (async () => {
            assertCurrent();
            const cached = options.read(request);
            if (cached) return cached;
            const uri = await options.download(request, controller.signal, assertCurrent);
            assertCurrent();
            return uri;
          })();
          // A native response-body read may ignore abort after headers arrived. Release
          // its queue slot on logout anyway; assertCurrent still prevents a late write.
          void Promise.race([download, cancelled]).then(resolve, reject).finally(() => {
            running -= 1;
            controller.signal.removeEventListener("abort", onAbort);
            controllers.delete(controller);
            drain();
          });
        };
        queue.push({ run, cancel: () => reject(new Error("Image request cancelled")) });
      });
      const promise = work.finally(() => {
        if (pending.get(key) === promise) pending.delete(key);
      });
      pending.set(key, promise);
      drain();
      return promise;
    },
    cancel() {
      epoch += 1;
      for (const controller of controllers) controller.abort();
      for (const entry of queue.splice(0)) entry.cancel();
      pending.clear();
    },
  };
}

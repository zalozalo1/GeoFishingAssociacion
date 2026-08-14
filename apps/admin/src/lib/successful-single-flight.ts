type Entry<T> = {
  promise: Promise<T | undefined>;
  expiresAt?: number;
};

type Clock = () => number;
type CleanupScheduler = (callback: () => void, delayMs: number) => void;

const defaultCleanupScheduler: CleanupScheduler = (callback, delayMs) => {
  const timer = setTimeout(callback, delayMs);
  timer.unref();
};

/**
 * Coalesces concurrent work by key and briefly reuses successful results.
 * Failed or empty results are never cached.
 */
export class SuccessfulSingleFlight<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly reuseWindowMs: number;
  private readonly clock: Clock;
  private readonly scheduleCleanup: CleanupScheduler;

  constructor(
    reuseWindowMs: number,
    clock: Clock = Date.now,
    scheduleCleanup: CleanupScheduler = defaultCleanupScheduler,
  ) {
    if (reuseWindowMs < 0) {
      throw new RangeError("reuseWindowMs must not be negative");
    }
    this.reuseWindowMs = reuseWindowMs;
    this.clock = clock;
    this.scheduleCleanup = scheduleCleanup;
  }

  run(key: string, work: () => Promise<T | undefined>) {
    const now = this.clock();
    const existing = this.entries.get(key);

    if (
      existing &&
      (existing.expiresAt === undefined || existing.expiresAt > now)
    ) {
      return existing.promise;
    }

    if (existing) this.entries.delete(key);

    const entry: Entry<T> = {
      promise: Promise.resolve(undefined),
    };

    entry.promise = work().then(
      (result) => {
        if (result === undefined) {
          if (this.entries.get(key) === entry) this.entries.delete(key);
          return undefined;
        }

        entry.expiresAt = this.clock() + this.reuseWindowMs;
        this.scheduleCleanup(() => {
          if (
            this.entries.get(key) === entry &&
            entry.expiresAt !== undefined &&
            entry.expiresAt <= this.clock()
          ) {
            this.entries.delete(key);
          }
        }, this.reuseWindowMs);
        return result;
      },
      (error: unknown) => {
        if (this.entries.get(key) === entry) this.entries.delete(key);
        throw error;
      },
    );

    this.entries.set(key, entry);
    return entry.promise;
  }
}

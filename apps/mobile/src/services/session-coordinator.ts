export class SessionCancelledError extends Error {
  constructor() {
    super('Session changed while the request was in progress');
    this.name = 'SessionCancelledError';
  }
}

export function isSessionCancelled(error: unknown): boolean {
  return error instanceof SessionCancelledError;
}

export interface SessionGenerationController {
  current: () => number;
  advance: () => number;
  assertCurrent: (generation: number) => void;
  commit: <T>(generation: number, action: () => T) => T;
}

export function createSessionGenerationController(): SessionGenerationController {
  let generation = 0;
  const assertCurrent = (expected: number) => {
    if (expected !== generation) throw new SessionCancelledError();
  };
  return {
    current: () => generation,
    advance: () => { generation += 1; return generation; },
    assertCurrent,
    commit: (expected, action) => {
      assertCurrent(expected);
      return action();
    },
  };
}

export interface SerialExecutor {
  run: <T>(task: () => Promise<T>) => Promise<T>;
}

export function createSerialExecutor(): SerialExecutor {
  let tail = Promise.resolve();
  return {
    run: <T>(task: () => Promise<T>) => {
      const result = tail.then(task, task);
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
  };
}

export async function persistThenCommit<T>(
  persist: () => Promise<void>,
  commit: () => T,
  rollback: () => Promise<unknown> = () => Promise.resolve(),
): Promise<T> {
  await persist();
  try {
    return commit();
  } catch (error) {
    try { await rollback(); } catch { /* Preserve the authoritative commit failure. */ }
    throw error;
  }
}

export interface LocalLogoutWork {
  refreshToken: string | null;
  cleanup: Promise<unknown>;
}

export async function completeBestEffortLogout(
  beginLocalLogout: () => LocalLogoutWork,
  revokeRefreshToken: (refreshToken: string) => Promise<unknown>,
): Promise<void> {
  const local = beginLocalLogout();
  const remote = local.refreshToken
    ? revokeRefreshToken(local.refreshToken).catch(() => undefined)
    : Promise.resolve();
  const [localResult] = await Promise.allSettled([local.cleanup, remote]);
  if (localResult.status === 'rejected') throw localResult.reason;
}

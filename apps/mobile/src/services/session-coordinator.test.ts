import assert from 'node:assert/strict';
import test from 'node:test';

import {
  completeBestEffortLogout,
  createSerialExecutor,
  createSessionGenerationController,
  isSessionCancelled,
  persistThenCommit,
} from './session-coordinator';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
}

test('a deferred refresh cannot restore a session after logout', async () => {
  const sessions = createSessionGenerationController();
  const response = deferred<string>();
  let storedToken: string | null = 'old-token';
  const refreshGeneration = sessions.current();
  const refresh = response.promise.then((token) => sessions.commit(refreshGeneration, () => {
    storedToken = token;
  }));

  sessions.advance();
  storedToken = null;
  response.resolve('stale-refreshed-token');

  await assert.rejects(refresh, isSessionCancelled);
  assert.equal(storedToken, null);
});

test('a deferred refresh cannot overwrite a newer login', async () => {
  const sessions = createSessionGenerationController();
  const response = deferred<string>();
  let storedToken = 'old-token';
  const refreshGeneration = sessions.current();
  const refresh = response.promise.then((token) => sessions.commit(refreshGeneration, () => {
    storedToken = token;
  }));

  const loginGeneration = sessions.advance();
  sessions.commit(loginGeneration, () => { storedToken = 'new-account-token'; });
  response.resolve('stale-refreshed-token');

  await assert.rejects(refresh, isSessionCancelled);
  assert.equal(storedToken, 'new-account-token');
});

test('serialized storage work never lets a read pass an unfinished clear', async () => {
  const serial = createSerialExecutor();
  const clearMayFinish = deferred<void>();
  const order: string[] = [];
  const clear = serial.run(async () => {
    order.push('clear:start');
    await clearMayFinish.promise;
    order.push('clear:end');
  });
  const read = serial.run(async () => { order.push('read'); return null; });

  await Promise.resolve();
  assert.deepEqual(order, ['clear:start']);
  clearMayFinish.resolve();
  await Promise.all([clear, read]);
  assert.deepEqual(order, ['clear:start', 'clear:end', 'read']);
});

test('an atomic snapshot write failure never commits its in-memory session', async () => {
  const writeFailure = new Error('snapshot write failed');
  let persisted = 'old-account-snapshot';
  let inMemory = 'old-account-snapshot';

  await assert.rejects(persistThenCommit(async () => {
    persisted = 'old-account-snapshot';
    throw writeFailure;
  }, () => {
    inMemory = 'new-account-snapshot';
  }), (error) => error === writeFailure);

  assert.equal(persisted, 'old-account-snapshot');
  assert.equal(inMemory, 'old-account-snapshot');
});

test('a generation change after persistence rolls back before memory commit', async () => {
  const sessions = createSessionGenerationController();
  const generation = sessions.current();
  let persisted: string | null = 'old-account-snapshot';
  let inMemory = 'old-account-snapshot';

  const write = persistThenCommit(async () => {
    persisted = 'stale-refreshed-snapshot';
    queueMicrotask(() => sessions.advance());
  }, () => sessions.commit(generation, () => {
    inMemory = 'stale-refreshed-snapshot';
  }), async () => {
    persisted = null;
  });

  await assert.rejects(write, isSessionCancelled);
  assert.equal(persisted, null);
  assert.equal(inMemory, 'old-account-snapshot');
});

test('logout clears locally before revoking the captured refresh token', async () => {
  let refreshToken: string | null = 'old-refresh';
  const order: string[] = [];

  await completeBestEffortLogout(() => {
    const captured = refreshToken;
    refreshToken = null;
    order.push('local:cleared');
    return { refreshToken: captured, cleanup: Promise.resolve() };
  }, async (captured) => {
    order.push(`remote:${captured}`);
  });

  assert.equal(refreshToken, null);
  assert.deepEqual(order, ['local:cleared', 'remote:old-refresh']);
});

test('logout ignores remote revoke failure but surfaces canonical local cleanup failure', async () => {
  await completeBestEffortLogout(
    () => ({ refreshToken: 'old-refresh', cleanup: Promise.resolve() }),
    async () => { throw new Error('remote unavailable'); },
  );

  const cleanupFailure = new Error('secure tombstone failed');
  await assert.rejects(completeBestEffortLogout(
    () => ({ refreshToken: 'old-refresh', cleanup: Promise.reject(cleanupFailure) }),
    async () => undefined,
  ), (error) => error === cleanupFailure);
});

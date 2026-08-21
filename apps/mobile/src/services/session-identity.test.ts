import assert from 'node:assert/strict';
import test from 'node:test';

import { createSessionIdentityTracker } from './session-identity';

test('same-user token rotation does not report an account boundary', () => {
  const changes: (string | null)[] = [];
  const tracker = createSessionIdentityTracker((userId) => changes.push(userId));
  tracker.prime('user-a');
  assert.equal(tracker.update('user-a'), false);
  assert.deepEqual(changes, []);
});

test('logout and account change report boundaries that clear private query state', () => {
  const changes: (string | null)[] = [];
  const tracker = createSessionIdentityTracker((userId) => changes.push(userId));
  tracker.prime('user-a');
  assert.equal(tracker.update(null), true);
  assert.equal(tracker.update('user-b'), true);
  assert.deepEqual(changes, [null, 'user-b']);
});

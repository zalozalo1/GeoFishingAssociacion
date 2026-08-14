import assert from 'node:assert/strict';
import test from 'node:test';

import { conflictRebaseVersion, photoStateAfterRemoteMetadata, replacementOperationId, resolveAcknowledgements } from './sync-ack';

test('only applied and duplicate operations leave the outbox', () => {
  const result = resolveAcknowledgements([
    { operation_id: 'older', entity_id: 'trip-1', status: 'applied', server_version: 2 },
    { operation_id: 'newest', entity_id: 'trip-1', status: 'conflict', server_version: 3 },
    { operation_id: 'other', entity_id: 'trip-2', status: 'duplicate', server_version: 1 },
  ]);
  assert.deepEqual(result.resolvedIds, ['older', 'other']);
  assert.deepEqual(result.conflicts.map((item) => item.operation_id), ['newest']);
  assert.equal(result.conflicts[0]?.server_version, 3);
});

test('a coalesced edit rotates its operation ID so an in-flight old acknowledgement cannot delete it', () => {
  const oldId = 'operation-v1';
  const newId = replacementOperationId(oldId, () => 'operation-v2');
  const resolved = resolveAcknowledgements([
    { operation_id: oldId, entity_id: 'trip-1', status: 'applied', server_version: 1 },
  ]);
  assert.notEqual(newId, oldId);
  assert.equal(resolved.resolvedIds.includes(newId), false);
});

test('client-wins conflict retry advances beyond the authoritative server version', () => {
  assert.equal(conflictRebaseVersion(7), 8);
  assert.equal(conflictRebaseVersion(null), null);
});

test('server metadata echo does not remove a local photo binary from the upload queue', () => {
  assert.equal(photoStateAfterRemoteMetadata({ localUri: 'file:///journal/catch.jpg', uploadStatus: 'pending' }), 'pending');
  assert.equal(photoStateAfterRemoteMetadata(null), 'uploaded');
});

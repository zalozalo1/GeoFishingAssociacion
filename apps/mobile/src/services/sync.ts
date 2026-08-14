import NetInfo from '@react-native-community/netinfo';
import * as BackgroundTask from 'expo-background-task';
import { randomUUID } from 'expo-crypto';
import * as TaskManager from 'expo-task-manager';

import { acknowledgeMutations, applyRemoteChanges, getDueMutations, getMeta, getPendingPhotos,
  markMutationsFailed, markPhotoUploaded, rebaseConflicts, setMeta } from '@/data/database';
import { ApiError, syncEnvelope, uploadPhotoContent } from './api';
import { resolveAcknowledgements } from './sync-ack';
import { getAccessToken, getCachedUser, getOrCreateDeviceId } from './token-storage';
import { handleAuthoritativeForbidden } from '@/stores/auth-store';

export const BACKGROUND_SYNC_TASK = 'geofishing-background-sync';
let syncInFlight: Promise<SyncResult> | null = null;

export interface SyncResult { synced: number; pending: number; error?: string }

async function uploadPhotosBestEffort(userId: string): Promise<void> {
  for (const photo of await getPendingPhotos(userId)) {
    try {
      await uploadPhotoContent(photo);
      await markPhotoUploaded(photo.id, photo.id);
    } catch {
      // The local file remains pending. Structured journal sync is never blocked by a photo.
    }
  }
}

async function performSync(): Promise<SyncResult> {
  const [network, token, user] = await Promise.all([NetInfo.fetch(), getAccessToken(), getCachedUser()]);
  if (!network.isConnected || !token || user?.status !== 'active') return { synced: 0, pending: 0 };
  const mutations = await getDueMutations(user.id);
  const cursorKey = `sync_cursor:${user.id}`;
  let cursor = Number(await getMeta(cursorKey) ?? 0);
  let synced = 0;
  try {
    let operations = mutations.map((m) => ({ operation_id: m.operationId, entity_id: m.entityId,
      version: m.version, deleted: m.deleted, changed_at: m.changedAt, payload: m.payload }));
    let hasMore = true;
    while (hasMore) {
      const response = await syncEnvelope({
        device_id: await getOrCreateDeviceId(randomUUID), pull_cursor: cursor,
        operations, pull_limit: 500,
      });
      const { resolvedIds, conflicts } = resolveAcknowledgements(response.acknowledgements);
      await applyRemoteChanges(response.changes, user.id);
      await acknowledgeMutations(resolvedIds);
      synced += resolvedIds.length;
      if (conflicts.length) {
        await rebaseConflicts(conflicts);
      }
      cursor = response.next_cursor;
      await setMeta(cursorKey, String(cursor));
      hasMore = response.has_more;
      operations = [];
    }
    await uploadPhotosBestEffort(user.id);
    return { synced, pending: (await getDueMutations(user.id)).length };
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      await handleAuthoritativeForbidden(error.message);
      return { synced: 0, pending: mutations.length, error: error.message };
    }
    if (mutations.length) await markMutationsFailed(mutations, error instanceof Error ? error.message : 'Sync failed');
    return { synced: 0, pending: mutations.length, error: error instanceof Error ? error.message : 'Sync failed' };
  }
}

export function synchronize(): Promise<SyncResult> {
  syncInFlight ??= performSync().finally(() => { syncInFlight = null; });
  return syncInFlight;
}

TaskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
  const result = await synchronize();
  return result.error ? BackgroundTask.BackgroundTaskResult.Failed : BackgroundTask.BackgroundTaskResult.Success;
});

export async function registerBackgroundSync(): Promise<void> {
  const registered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK);
  if (!registered) await BackgroundTask.registerTaskAsync(BACKGROUND_SYNC_TASK, { minimumInterval: 15 });
}

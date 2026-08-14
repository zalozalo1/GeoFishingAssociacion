import type { SyncAcknowledgement } from '@/types/sync';

export function replacementOperationId(currentId: string, createId: () => string): string {
  const replacement = createId();
  if (replacement === currentId) throw new Error('Replacement operation ID must be unique');
  return replacement;
}

export function conflictRebaseVersion(serverVersion: number | null): number | null {
  return serverVersion == null ? null : serverVersion + 1;
}

export function photoStateAfterRemoteMetadata(existing: { localUri: string; uploadStatus: 'pending' | 'uploaded' } | null): 'pending' | 'uploaded' {
  return existing?.localUri && existing.uploadStatus === 'pending' ? 'pending' : 'uploaded';
}

export function resolveAcknowledgements(items: SyncAcknowledgement[]): {
  resolvedIds: string[];
  conflicts: SyncAcknowledgement[];
} {
  return {
    resolvedIds: items.filter((item) => item.status === 'applied' || item.status === 'duplicate')
      .map((item) => item.operation_id),
    conflicts: items.filter((item) => item.status === 'conflict'),
  };
}

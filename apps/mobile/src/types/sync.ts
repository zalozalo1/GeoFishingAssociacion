export type EntityKind = 'trip' | 'event' | 'catch' | 'photo';

export interface PhotoSyncPayload extends Record<string, unknown> {
  kind: 'photo';
  trip_id: string;
  catch_id: string | null;
  captured_at: string;
}

export interface OutboxMutation {
  operationId: string;
  entityId: string;
  version: number;
  deleted: boolean;
  changedAt: string;
  payload: Record<string, unknown> & { kind: EntityKind };
  attempts: number;
}

export interface SyncOperation {
  operation_id: string;
  entity_id: string;
  version: number;
  deleted: boolean;
  changed_at: string;
  payload: Record<string, unknown> & { kind: EntityKind };
}

export interface SyncRequest {
  device_id: string;
  pull_cursor: number;
  operations: SyncOperation[];
  pull_limit: number;
}

export interface SyncAcknowledgement {
  operation_id: string;
  entity_id: string;
  status: 'applied' | 'duplicate' | 'conflict';
  server_version: number | null;
}

export interface SyncChange {
  change_id: number;
  entity_id: string;
  version: number;
  deleted: boolean;
  changed_at: string;
  payload: Record<string, unknown> & { kind: EntityKind };
}

export interface SyncResponse {
  acknowledgements: SyncAcknowledgement[];
  changes: SyncChange[];
  next_cursor: number;
  has_more: boolean;
}

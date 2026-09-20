import type { ActivityNotification, NotificationKind, Reaction } from '@/types/models';

import { apiFetch } from './api';
import { mapAuthorDto, type AuthorDto } from './trip-contract';

interface NotificationDto {
  id: number;
  kind: NotificationKind;
  actor: AuthorDto;
  trip_id: string;
  trip_spot_name: string;
  comment_id: string | null;
  reaction: Reaction | null;
  version: number;
  read_at: string | null;
  created_at: string;
  updated_at: string;
}

interface NotificationPageDto {
  items: NotificationDto[];
  unread_count: number;
  next_cursor: string | null;
}

export interface NotificationPage {
  items: ActivityNotification[];
  unreadCount: number;
  nextCursor: string | null;
}

function mapNotification(dto: NotificationDto): ActivityNotification {
  return {
    id: dto.id,
    kind: dto.kind,
    actor: mapAuthorDto(dto.actor),
    tripId: dto.trip_id,
    tripSpotName: dto.trip_spot_name,
    commentId: dto.comment_id,
    reaction: dto.reaction,
    version: dto.version,
    readAt: dto.read_at,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
  };
}

export async function getNotificationPage(
  cursor: string | null,
  limit = 20,
  signal?: AbortSignal,
): Promise<NotificationPage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  const dto = await apiFetch<NotificationPageDto>(
    `/api/v1/notifications?${params.toString()}`,
    { signal },
  );
  return {
    items: dto.items.map(mapNotification),
    unreadCount: dto.unread_count,
    nextCursor: dto.next_cursor,
  };
}

export async function getNotificationUnreadCount(signal?: AbortSignal): Promise<number> {
  const dto = await apiFetch<{ unread_count: number }>(
    '/api/v1/notifications/unread-count',
    { signal },
  );
  return dto.unread_count;
}

export async function markNotificationRead(id: number): Promise<void> {
  await apiFetch(`/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: 'PUT' });
}

export async function markAllNotificationsRead(): Promise<number> {
  const dto = await apiFetch<{ updated: number; unread_count: number }>(
    '/api/v1/notifications/read-all',
    { method: 'POST' },
  );
  return dto.updated;
}

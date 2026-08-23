import type {
  CatchRecord,
  DeleteTripResult,
  FeedScope,
  FinishedTripInput,
  PhotoRecord,
  ReactionCount,
  Trip,
  TripDetails,
  TripEvent,
  TripFeedItem,
  TripPoint,
} from '@/types/models';

import { ApiError, apiFetch, uploadApiForm } from './api';
import type { PhotoDraft } from './media';
import {
  assertRecoveredTripCreate,
  buildDeleteTripPath,
  buildTripPagePath,
  mapAuthorDto,
  mapTripDto,
  mapTripFeedDto,
  mapTripPageDto,
  serializeTripInput,
  shouldRecoverAmbiguousTripCreate,
  type AuthorDto,
  type TripDto,
  type TripPageDto,
} from './trip-contract';

interface CatchDto {
  id: string;
  trip_id: string;
  species: string;
  weight_kg: number | null;
  length_cm: number | null;
  bait: string;
  equipment: string;
  latitude: number;
  longitude: number;
  caught_at: string;
  version: number;
  updated_at: string;
}

interface EventDto {
  id: string;
  trip_id: string;
  event_type: TripEvent['type'];
  latitude: number | null;
  longitude: number | null;
  details: Record<string, unknown>;
  occurred_at: string;
  version: number;
  updated_at: string;
}

interface PhotoDto {
  id: string;
  trip_id: string;
  catch_id: string | null;
  content_type: string;
  byte_size: number;
  captured_at: string;
  version: number;
  updated_at: string;
}

interface TripPointDto {
  id: string;
  author: AuthorDto;
  spot_name: string;
  latitude: number;
  longitude: number;
  started_at: string;
  catch_count: number;
  is_own: boolean;
}

interface TripDetailsDto {
  trip: TripDto;
  catches: CatchDto[];
  events: EventDto[];
  photos: PhotoDto[];
  reaction_summary: ReactionCount[];
}

export interface JournalOverview {
  totalTrips: number;
  totalCatches: number;
  recentTrip: TripFeedItem | null;
}

export interface TripPage {
  items: TripFeedItem[];
  nextCursor: string | null;
}

function mapPhoto(dto: PhotoDto): PhotoRecord {
  return {
    id: dto.id,
    tripId: dto.trip_id,
    catchId: dto.catch_id,
    contentType: dto.content_type,
    byteSize: dto.byte_size,
    capturedAt: dto.captured_at,
    version: dto.version,
    updatedAt: dto.updated_at,
  };
}

function eventValue(dto: EventDto): string {
  if (dto.event_type === 'bait_change') return String(dto.details.bait ?? '');
  if (dto.event_type === 'note') return String(dto.details.text ?? '');
  return '';
}

export async function getJournalOverview(signal?: AbortSignal): Promise<JournalOverview> {
  const dto = await apiFetch<{ total_trips: number; total_catches: number; recent_trip: TripDto | null }>(
    '/api/v1/journal/overview', { signal },
  );
  return {
    totalTrips: dto.total_trips,
    totalCatches: dto.total_catches,
    recentTrip: dto.recent_trip ? mapTripFeedDto(dto.recent_trip) : null,
  };
}

export async function getTripPage(
  cursor: string | null,
  limit = 20,
  scope: FeedScope = 'community',
  signal?: AbortSignal,
): Promise<TripPage> {
  return mapTripPageDto(await apiFetch<TripPageDto>(buildTripPagePath(cursor, limit, scope), { signal }));
}

export async function getTripPoints(signal?: AbortSignal): Promise<TripPoint[]> {
  const dto = await apiFetch<{ items: TripPointDto[] }>('/api/v1/trips/points', { signal });
  return dto.items.map((item) => ({
    id: item.id,
    author: mapAuthorDto(item.author),
    spotName: item.spot_name,
    latitude: item.latitude,
    longitude: item.longitude,
    startedAt: item.started_at,
    catchCount: item.catch_count,
    isOwn: item.is_own,
  }));
}

async function getTripDetailsDto(id: string, signal?: AbortSignal): Promise<TripDetailsDto> {
  return apiFetch<TripDetailsDto>(
    `/api/v1/trips/${encodeURIComponent(id)}`, { signal },
  );
}

function mapTripDetailsDto(dto: TripDetailsDto): TripDetails {
  return {
    trip: mapTripDto(dto.trip),
    catches: dto.catches.map((item): CatchRecord => ({
      id: item.id,
      tripId: item.trip_id,
      species: item.species,
      weight: item.weight_kg,
      length: item.length_cm,
      bait: item.bait,
      equipment: item.equipment,
      latitude: item.latitude,
      longitude: item.longitude,
      occurredAt: item.caught_at,
      updatedAt: item.updated_at,
      version: item.version,
    })),
    events: dto.events.map((item): TripEvent => ({
      id: item.id,
      tripId: item.trip_id,
      type: item.event_type,
      value: eventValue(item),
      latitude: item.latitude,
      longitude: item.longitude,
      occurredAt: item.occurred_at,
      updatedAt: item.updated_at,
      version: item.version,
    })),
    photos: dto.photos.map(mapPhoto),
    reactionSummary: dto.reaction_summary,
  };
}

export async function getTripDetails(id: string, signal?: AbortSignal): Promise<TripDetails> {
  return mapTripDetailsDto(await getTripDetailsDto(id, signal));
}

export async function createTrip(id: string, input: FinishedTripInput): Promise<Trip> {
  const attempted = serializeTripInput(input);
  try {
    return mapTripDto(await apiFetch<TripDto>('/api/v1/trips', {
      method: 'POST', body: JSON.stringify({ id, ...attempted }),
    }));
  } catch (error) {
    const mayBeAmbiguousCreate = error instanceof ApiError && shouldRecoverAmbiguousTripCreate(error.status);
    if (!mayBeAmbiguousCreate) throw error;
    let recovered: TripDto;
    try {
      recovered = (await getTripDetailsDto(id)).trip;
    } catch (lookupError) {
      if (lookupError instanceof ApiError && (lookupError.status === 401 || lookupError.status === 403)) throw lookupError;
      throw error;
    }
    return mapTripDto(assertRecoveredTripCreate(recovered, attempted));
  }
}

export async function updateTrip(id: string, version: number, input: FinishedTripInput): Promise<Trip> {
  return mapTripDto(await apiFetch<TripDto>(`/api/v1/trips/${encodeURIComponent(id)}`, {
    method: 'PUT', body: JSON.stringify({ version, ...serializeTripInput(input) }),
  }));
}

export async function deleteTrip(id: string, version: number, photoCount: number): Promise<DeleteTripResult> {
  const dto = await apiFetch<{ trip_id: string; catch_count: number; event_count: number; photo_count: number }>(
    buildDeleteTripPath(id, version, photoCount),
    { method: 'DELETE' },
  );
  return {
    tripId: dto.trip_id,
    catchCount: dto.catch_count,
    eventCount: dto.event_count,
    photoCount: dto.photo_count,
  };
}

export async function uploadTripPhoto(tripId: string, draft: PhotoDraft): Promise<PhotoRecord> {
  const form = new FormData();
  form.append('file', {
    uri: draft.uri,
    name: `${draft.id}.jpg`,
    type: 'image/jpeg',
  } as unknown as Blob);
  form.append('captured_at', draft.capturedAt);
  const dto = await uploadApiForm<PhotoDto>(
    `/api/v1/trips/${encodeURIComponent(tripId)}/photos/${encodeURIComponent(draft.id)}`,
    form,
  );
  return mapPhoto(dto);
}

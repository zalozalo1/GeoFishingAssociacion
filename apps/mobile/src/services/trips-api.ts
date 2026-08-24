import type {
  DeleteTripResult,
  FeedScope,
  FinishedTripInput,
  PhotoRecord,
  ReactionCount,
  Trip,
  TripDetails,
  TripFeedItem,
  TripPoint,
} from '@/types/models';

import { ApiError, apiFetch, uploadApiForm } from './api';
import type { MediaDraft } from './media';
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

interface PhotoDto {
  id: string;
  trip_id: string;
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
  is_own: boolean;
}

interface TripDetailsDto {
  trip: TripDto;
  photos: PhotoDto[];
  reaction_summary: ReactionCount[];
}

export interface JournalOverview {
  totalTrips: number;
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
    contentType: dto.content_type,
    byteSize: dto.byte_size,
    capturedAt: dto.captured_at,
    version: dto.version,
    updatedAt: dto.updated_at,
  };
}

export async function getJournalOverview(signal?: AbortSignal): Promise<JournalOverview> {
  const dto = await apiFetch<{ total_trips: number; recent_trip: TripDto | null }>(
    '/api/v1/journal/overview', { signal },
  );
  return {
    totalTrips: dto.total_trips,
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
  const dto = await apiFetch<{ trip_id: string }>(
    buildDeleteTripPath(id, version, photoCount),
    { method: 'DELETE' },
  );
  return { tripId: dto.trip_id };
}

/**
 * Upload one photo or video against its client-generated id.
 *
 * The endpoint is the same for both kinds -- the API tells them apart by the declared
 * content type -- so a retry after a lost response is still idempotent on the draft's id.
 */
export async function uploadTripMedia(tripId: string, draft: MediaDraft): Promise<PhotoRecord> {
  const form = new FormData();
  form.append('file', {
    uri: draft.uri,
    name: draft.fileName,
    type: draft.mimeType,
  } as unknown as Blob);
  form.append('captured_at', draft.capturedAt);
  const dto = await uploadApiForm<PhotoDto>(
    `/api/v1/trips/${encodeURIComponent(tripId)}/photos/${encodeURIComponent(draft.id)}`,
    form,
  );
  return mapPhoto(dto);
}

import type {
  DeleteTripResult,
  FeedScope,
  FinishedTripInput,
  PhotoRecord,
  ReactionCount,
  NearbySpot,
  SpotPoint,
  TripDetails,
  TripFeedItem,
  TripPoint,
} from '@/types/models';

import { ApiError, apiFetch, uploadApiForm } from './api';
import type { MapViewport } from './map-viewport';
import type { MediaDraft } from './media';
import {
  assertRecoveredTripCreate,
  buildDeleteTripPath,
  buildTripPagePath,
  buildTripPointsPath,
  mapAuthorDto,
  mapTripFeedDto,
  mapTripPageDto,
  mapSpotDto,
  serializeTripInput,
  shouldRecoverAmbiguousTripCreate,
  type AuthorDto,
  type TripDto,
  type TripPageDto,
  type SpotDto,
} from './trip-contract';

interface PhotoDto {
  id: string;
  trip_id: string;
  content_type: string;
  byte_size: number;
  purpose?: 'gallery' | 'setup';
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

/** One window's worth of map spots, and how completely it answered that window. */
export interface TripPointPage {
  items: TripPoint[];
  /**
   * The window holds more spots than the cap returned. What came back is still the most
   * recent, so the map draws it and invites a closer look rather than claiming completeness.
   */
  truncated: boolean;
  /** The window these spots answer, echoed so a caller can prune what it already holds. */
  bounds: MapViewport | null;
}

export interface SpotPointPage {
  items: SpotPoint[];
  truncated: boolean;
  bounds: MapViewport | null;
}

interface SpotSummaryDto extends SpotDto {
  trip_count: number;
  latest_trip_at: string;
}

interface NearbySpotDto extends SpotSummaryDto {
  distance_m: number;
}

function mapSpotSummary(dto: SpotSummaryDto): SpotPoint {
  return {
    ...mapSpotDto(dto),
    tripCount: dto.trip_count,
    latestTripAt: dto.latest_trip_at,
  };
}

/** How many spots one viewport request may return; mirrors the server's own cap. */
export const TRIP_POINT_PAGE_SIZE = 200;

function mapPhoto(dto: PhotoDto): PhotoRecord {
  return {
    id: dto.id,
    tripId: dto.trip_id,
    contentType: dto.content_type,
    byteSize: dto.byte_size,
    purpose: dto.purpose ?? 'gallery',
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

/** Page the shared journal narrowed to one member, for their public profile. */
export async function getMemberTripPage(
  memberId: string,
  cursor: string | null,
  limit = 20,
  signal?: AbortSignal,
): Promise<TripPage> {
  const params = new URLSearchParams({ limit: String(limit), author: memberId });
  if (cursor) params.set('cursor', cursor);
  return mapTripPageDto(await apiFetch<TripPageDto>(`/api/v1/trips?${params.toString()}`, { signal }));
}

export async function getSpotTripPage(
  spotId: string,
  cursor: string | null,
  limit = 20,
  signal?: AbortSignal,
): Promise<TripPage> {
  return mapTripPageDto(await apiFetch<TripPageDto>(
    buildTripPagePath(cursor, limit, 'community', spotId), { signal },
  ));
}

export async function getSpot(id: string, signal?: AbortSignal): Promise<SpotPoint> {
  return mapSpotSummary(await apiFetch<SpotSummaryDto>(
    `/api/v1/spots/${encodeURIComponent(id)}`, { signal },
  ));
}

export async function getNearbySpots(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<NearbySpot[]> {
  const params = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude), radius_m: '250', limit: '8',
  });
  const dto = await apiFetch<{ items: NearbySpotDto[] }>(`/api/v1/spots/nearby?${params}`, { signal });
  return dto.items.map((item) => ({ ...mapSpotSummary(item), distanceM: item.distance_m }));
}

export async function getSpotPoints(
  bounds: MapViewport | null,
  signal?: AbortSignal,
): Promise<SpotPointPage> {
  const path = buildTripPointsPath(bounds, TRIP_POINT_PAGE_SIZE).replace('/trips/points', '/spots/points');
  const dto = await apiFetch<{ items: SpotSummaryDto[]; truncated?: boolean }>(path, { signal });
  return { items: dto.items.map(mapSpotSummary), truncated: dto.truncated ?? false, bounds };
}

export async function getTripPoints(
  bounds: MapViewport | null,
  signal?: AbortSignal,
): Promise<TripPointPage> {
  const dto = await apiFetch<{ items: TripPointDto[]; truncated?: boolean }>(
    buildTripPointsPath(bounds, TRIP_POINT_PAGE_SIZE), { signal },
  );
  return {
    items: dto.items.map((item) => ({
      id: item.id,
      author: mapAuthorDto(item.author),
      spotName: item.spot_name,
      latitude: item.latitude,
      longitude: item.longitude,
      startedAt: item.started_at,
      isOwn: item.is_own,
    })),
    truncated: dto.truncated ?? false,
    bounds,
  };
}

async function getTripDetailsDto(id: string, signal?: AbortSignal): Promise<TripDetailsDto> {
  return apiFetch<TripDetailsDto>(
    `/api/v1/trips/${encodeURIComponent(id)}`, { signal },
  );
}

function mapTripDetailsDto(dto: TripDetailsDto): TripDetails {
  return {
    // Read as a feed item rather than a bare trip: the response carries the cover and the
    // counts a feed card draws, and re-reading one trip is how a card is corrected after a
    // write without refetching the pages around it.
    trip: mapTripFeedDto(dto.trip),
    photos: dto.photos.map(mapPhoto),
    reactionSummary: dto.reaction_summary,
  };
}

export async function getTripDetails(id: string, signal?: AbortSignal): Promise<TripDetails> {
  return mapTripDetailsDto(await getTripDetailsDto(id, signal));
}

export async function createTrip(id: string, input: FinishedTripInput): Promise<TripFeedItem> {
  const attempted = serializeTripInput(input);
  try {
    return mapTripFeedDto(await apiFetch<TripDto>('/api/v1/trips', {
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
    return mapTripFeedDto(assertRecoveredTripCreate(recovered, attempted));
  }
}

export async function updateTrip(
  id: string, version: number, input: FinishedTripInput,
): Promise<TripFeedItem> {
  return mapTripFeedDto(await apiFetch<TripDto>(`/api/v1/trips/${encodeURIComponent(id)}`, {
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
export async function uploadTripMedia(
  tripId: string,
  draft: MediaDraft,
  purpose: 'gallery' | 'setup' = 'gallery',
): Promise<PhotoRecord> {
  // Built on demand rather than once: a retried upload needs a body that has not already
  // been handed to fetch, and the draft's id keeps the second attempt idempotent.
  const buildForm = () => {
    const form = new FormData();
    form.append('file', {
      uri: draft.uri,
      name: draft.fileName,
      type: draft.mimeType,
    } as unknown as Blob);
    form.append('captured_at', draft.capturedAt);
    form.append('purpose', purpose);
    return form;
  };
  const dto = await uploadApiForm<PhotoDto>(
    `/api/v1/trips/${encodeURIComponent(tripId)}/photos/${encodeURIComponent(draft.id)}`,
    buildForm,
  );
  return mapPhoto(dto);
}

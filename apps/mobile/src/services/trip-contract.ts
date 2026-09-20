import type { Author, FeedScope, FinishedTripInput, Reaction, Spot, Trip, TripFeedItem } from '@/types/models';
import { mediaKindOf } from '@/types/models';

import { ApiError } from './api-error';
import type { MapViewport } from './map-viewport';
import { mapProfileImageDto } from './profile-contract';

/** Mirrors the server's write limits so a bad form is caught before the round trip. */
export const MAX_BAITS = 8;
export const MAX_BAIT_LENGTH = 100;
export const MAX_PARTICIPANT_MEMBERS = 10;

export interface AuthorDto {
  id: string;
  name: string;
  avatar_media_id?: string | null;
  avatar_version?: string | null;
}

export interface TripDto {
  id: string;
  user_id: string;
  author: AuthorDto;
  spot_name: string;
  spot_id?: string | null;
  spot_version?: number | null;
  spot?: SpotDto | null;
  fishing_mode: 'shore' | 'boat';
  latitude: number;
  longitude: number;
  participants: string[];
  participant_ids: string[];
  participant_members: AuthorDto[];
  target_species: string[];
  equipment: string;
  baits: string[];
  /** The comma-joined mirror of `baits`, kept by the API for pre-multi-bait clients. */
  bait?: string;
  water_temperature: number | null;
  air_temperature_c: number | null;
  wind_speed_kph: number | null;
  air_pressure_hpa: number | null;
  weather_summary: string | null;
  weather_description: string | null;
  weather_source: string | null;
  weather_observed_at: string | null;
  catch_rating: number | null;
  catch_review: string | null;
  notes: string | null;
  started_at: string;
  finished_at: string | null;
  version: number;
  updated_at: string;
  photo_count: number;
  gallery_media_count?: number;
  cover_photo_id: string | null;
  cover_content_type: string | null;
  reaction_count: number;
  comment_count: number;
  viewer_reaction: Reaction | null;
}

export interface SpotDto {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  version: number;
}

export interface TripWriteDto {
  spot_name: string;
  spot_id?: string;
  spot_version?: number;
  fishing_mode: 'shore' | 'boat';
  latitude: number;
  longitude: number;
  participants: string[];
  participant_ids: string[];
  target_species: string[];
  equipment: string;
  baits: string[];
  water_temperature: number | null;
  air_temperature_c: number | null;
  wind_speed_kph: number | null;
  air_pressure_hpa: number | null;
  weather_summary: string | null;
  weather_description: string | null;
  weather_source: string | null;
  weather_observed_at: string | null;
  catch_rating: number | null;
  catch_review: string | null;
  notes: string | null;
  started_at: string;
  finished_at: string;
}

export interface TripPageDto {
  items: TripDto[];
  next_cursor: string | null;
}

export interface TripPageResult {
  items: TripFeedItem[];
  nextCursor: string | null;
}

const tripWriteFields = {
  spot_name: true,
  spot_id: true,
  spot_version: true,
  fishing_mode: true,
  latitude: true,
  longitude: true,
  participants: true,
  participant_ids: true,
  target_species: true,
  equipment: true,
  baits: true,
  water_temperature: true,
  air_temperature_c: true,
  wind_speed_kph: true,
  air_pressure_hpa: true,
  weather_summary: true,
  weather_description: true,
  weather_source: true,
  weather_observed_at: true,
  catch_rating: true,
  catch_review: true,
  notes: true,
  started_at: true,
  finished_at: true,
} satisfies Record<keyof TripWriteDto, true>;

const tripWriteFieldNames = Object.keys(tripWriteFields) as (keyof TripWriteDto)[];

function exactWriteValueMatch(recovered: TripDto[keyof TripWriteDto], attempted: TripWriteDto[keyof TripWriteDto]): boolean {
  if (Array.isArray(recovered) || Array.isArray(attempted)) {
    return Array.isArray(recovered) && Array.isArray(attempted)
      && recovered.length === attempted.length
      && recovered.every((value, index) => value === attempted[index]);
  }
  return recovered === attempted;
}

export function assertRecoveredTripCreate(recovered: TripDto, attempted: TripWriteDto): TripDto {
  const exactMatch = tripWriteFieldNames.every((field) => (
    attempted[field] === undefined || exactWriteValueMatch(recovered[field], attempted[field])
  ));
  if (!exactMatch) {
    throw new ApiError(
      409,
      'This trip already exists with different data. Close this form and reload your trips before editing it.',
      { tripId: recovered.id },
    );
  }
  return recovered;
}

const textList = (value: string): string[] => value.split(',').map((item) => item.trim()).filter(Boolean);

/** Mirrors the server's own normalization so a retry compares equal to what it stored. */
const uniqueTrimmed = (values: string[]): string[] => {
  const seen = new Set<string>();
  return values.map((value) => value.trim()).filter((value) => {
    const key = value.toLocaleLowerCase();
    if (!value || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const normalizedBaits = (values: string[]): string[] => uniqueTrimmed(values);

function validateInput(input: FinishedTripInput): void {
  const startedAt = Date.parse(input.startedAt);
  const endedAt = Date.parse(input.endedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) throw new Error('Choose valid trip dates');
  if (endedAt < startedAt) throw new Error('End time must be on or after start time');
  if (endedAt > Date.now()) throw new Error('End time cannot be in the future');
  if (!input.spotName.trim() || input.spotName.trim().length > 200) throw new Error('Spot name must be 1-200 characters');
  if (Boolean(input.spotId) !== (input.spotVersion != null)) {
    throw new Error('A shared spot id and version must be selected together');
  }
  if (!input.equipment.trim() || input.equipment.trim().length > 500) throw new Error('Setup must be 1-500 characters');
  const baits = normalizedBaits(input.baits);
  if (!baits.length) throw new Error('Choose at least one bait');
  if (baits.length > MAX_BAITS) throw new Error(`Choose at most ${MAX_BAITS} baits`);
  if (baits.some((bait) => bait.length > MAX_BAIT_LENGTH)) {
    throw new Error(`Each bait must be at most ${MAX_BAIT_LENGTH} characters`);
  }
  if (input.participantIds.length > MAX_PARTICIPANT_MEMBERS) {
    throw new Error(`Tag at most ${MAX_PARTICIPANT_MEMBERS} members`);
  }
  if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90
    || !Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
    throw new Error('GPS coordinates are outside valid ranges');
  }
  if ((input.notes?.length ?? 0) > 5000) throw new Error('Notes must be at most 5,000 characters');
}

export function serializeTripInput(input: FinishedTripInput): TripWriteDto {
  validateInput(input);
  const spotReference = input.spotId && input.spotVersion != null
    ? { spot_id: input.spotId, spot_version: input.spotVersion }
    : {};
  return {
    spot_name: input.spotName.trim(),
    ...spotReference,
    fishing_mode: input.fishingMode,
    latitude: input.latitude,
    longitude: input.longitude,
    participants: uniqueTrimmed(textList(input.participants)),
    participant_ids: [...new Set(input.participantIds)],
    target_species: uniqueTrimmed(textList(input.targetSpecies)),
    equipment: input.equipment.trim(),
    baits: normalizedBaits(input.baits),
    water_temperature: input.waterTemperature ?? null,
    air_temperature_c: input.airTemperatureC ?? null,
    wind_speed_kph: input.windSpeedKph ?? null,
    air_pressure_hpa: input.airPressureHpa ?? null,
    weather_summary: input.weatherSummary?.trim() || null,
    weather_description: input.weatherDescription?.trim() || null,
    weather_source: input.weatherSource?.trim() || null,
    weather_observed_at: input.weatherObservedAt ?? null,
    catch_rating: input.catchRating ?? null,
    catch_review: input.catchReview?.trim() || null,
    notes: input.notes.trim() || null,
    started_at: new Date(input.startedAt).toISOString(),
    finished_at: new Date(input.endedAt).toISOString(),
  };
}

export function mapAuthorDto(dto: AuthorDto): Author {
  return { id: dto.id, name: dto.name, avatar: mapProfileImageDto(dto.avatar_media_id, dto.avatar_version) };
}

export function mapSpotDto(dto: SpotDto): Spot {
  return {
    id: dto.id,
    name: dto.name,
    latitude: dto.latitude,
    longitude: dto.longitude,
    version: dto.version,
  };
}

export function mapTripDto(dto: TripDto): Trip {
  return {
    id: dto.id,
    userId: dto.user_id,
    author: mapAuthorDto(dto.author),
    spotName: dto.spot_name,
    spot: dto.spot ? mapSpotDto(dto.spot) : null,
    fishingMode: dto.fishing_mode,
    participants: dto.participants.join(', '),
    participantMembers: (dto.participant_members ?? []).map(mapAuthorDto),
    targetSpecies: dto.target_species.join(', '),
    equipment: dto.equipment,
    baits: dto.baits ?? (dto.bait ? textList(dto.bait) : []),
    waterTemperature: dto.water_temperature,
    airTemperatureC: dto.air_temperature_c,
    windSpeedKph: dto.wind_speed_kph,
    airPressureHpa: dto.air_pressure_hpa,
    weatherSummary: dto.weather_summary,
    weatherDescription: dto.weather_description,
    weatherSource: dto.weather_source,
    weatherObservedAt: dto.weather_observed_at,
    catchRating: dto.catch_rating,
    catchReview: dto.catch_review,
    notes: dto.notes ?? '',
    latitude: dto.latitude,
    longitude: dto.longitude,
    startedAt: dto.started_at,
    endedAt: dto.finished_at ?? dto.started_at,
    updatedAt: dto.updated_at,
    version: dto.version,
    photoCount: dto.photo_count,
    galleryMediaCount: dto.gallery_media_count ?? dto.photo_count,
    reactionCount: dto.reaction_count,
    commentCount: dto.comment_count,
    viewerReaction: dto.viewer_reaction,
  };
}

export function mapTripFeedDto(dto: TripDto): TripFeedItem {
  return {
    ...mapTripDto(dto),
    coverPhotoId: dto.cover_photo_id,
    coverMediaKind: mediaKindOf(dto.cover_content_type ?? ''),
    photoCount: dto.photo_count,
    galleryMediaCount: dto.gallery_media_count ?? dto.photo_count,
  };
}

export function buildTripPagePath(
  cursor: string | null,
  limit: number,
  scope: FeedScope = 'community',
  spotId?: string,
): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  // The feed endpoint is shared; `author=me` is what narrows it back to the signed-in
  // member, so the "Mine" view is the same query rather than a second endpoint.
  if (scope === 'mine') params.set('author', 'me');
  if (spotId) params.set('spot_id', spotId);
  return `/api/v1/trips?${params.toString()}`;
}

/**
 * The map's request for one window's worth of spots.
 *
 * A `null` window asks for the whole club, still capped by the server. That is what a
 * caller with no camera yet gets, not the ordinary case: the map reports what it is
 * showing so panning fetches the next region instead of holding every spot at once.
 */
export function buildTripPointsPath(bounds: MapViewport | null, limit: number): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (bounds) {
    // All four edges or none: the API refuses a half-specified box rather than widening
    // the missing edge to the whole world.
    params.set('north', String(bounds.north));
    params.set('south', String(bounds.south));
    params.set('east', String(bounds.east));
    params.set('west', String(bounds.west));
  }
  return `/api/v1/trips/points?${params.toString()}`;
}

export function buildDeleteTripPath(id: string, version: number, photoCount: number): string {
  const params = new URLSearchParams({ version: String(version), photo_count: String(photoCount) });
  return `/api/v1/trips/${encodeURIComponent(id)}?${params.toString()}`;
}

export function shouldRecoverAmbiguousTripCreate(status: number): boolean {
  return status === 0;
}

export function mapTripPageDto(dto: TripPageDto): TripPageResult {
  return { items: dto.items.map(mapTripFeedDto), nextCursor: dto.next_cursor };
}

import type { Author, FeedScope, FinishedTripInput, Reaction, Trip, TripFeedItem } from '@/types/models';

import { ApiError } from './api-error';

export interface AuthorDto {
  id: string;
  name: string;
}

export interface TripDto {
  id: string;
  user_id: string;
  author: AuthorDto;
  spot_name: string;
  fishing_mode: 'shore' | 'boat';
  latitude: number;
  longitude: number;
  participants: string[];
  target_species: string[];
  equipment: string;
  initial_bait: string;
  current_bait: string;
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
  catch_count: number;
  bite_count: number;
  photo_count: number;
  cover_photo_id: string | null;
  reaction_count: number;
  comment_count: number;
  viewer_reaction: Reaction | null;
}

export interface TripWriteDto {
  spot_name: string;
  fishing_mode: 'shore' | 'boat';
  latitude: number;
  longitude: number;
  participants: string[];
  target_species: string[];
  equipment: string;
  initial_bait: string;
  current_bait: string;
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
  fishing_mode: true,
  latitude: true,
  longitude: true,
  participants: true,
  target_species: true,
  equipment: true,
  initial_bait: true,
  current_bait: true,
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
  const exactMatch = tripWriteFieldNames.every((field) => exactWriteValueMatch(recovered[field], attempted[field]));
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

function validateInput(input: FinishedTripInput): void {
  const startedAt = Date.parse(input.startedAt);
  const endedAt = Date.parse(input.endedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) throw new Error('Choose valid trip dates');
  if (endedAt < startedAt) throw new Error('End time must be on or after start time');
  if (endedAt > Date.now()) throw new Error('End time cannot be in the future');
  if (!input.spotName.trim() || input.spotName.trim().length > 200) throw new Error('Spot name must be 1-200 characters');
  if (!input.equipment.trim() || input.equipment.trim().length > 500) throw new Error('Setup must be 1-500 characters');
  if (!input.bait.trim() || input.bait.trim().length > 200) throw new Error('Bait must be 1-200 characters');
  if (!input.currentBait.trim() || input.currentBait.trim().length > 200) throw new Error('Current bait must be 1-200 characters');
  if (!Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90
    || !Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
    throw new Error('GPS coordinates are outside valid ranges');
  }
  if ((input.notes?.length ?? 0) > 5000) throw new Error('Notes must be at most 5,000 characters');
}

export function serializeTripInput(input: FinishedTripInput): TripWriteDto {
  validateInput(input);
  return {
    spot_name: input.spotName.trim(),
    fishing_mode: input.fishingMode,
    latitude: input.latitude,
    longitude: input.longitude,
    participants: textList(input.participants),
    target_species: textList(input.targetSpecies),
    equipment: input.equipment.trim(),
    initial_bait: input.bait.trim(),
    current_bait: input.currentBait.trim(),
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
  return { id: dto.id, name: dto.name };
}

export function mapTripDto(dto: TripDto): Trip {
  return {
    id: dto.id,
    userId: dto.user_id,
    author: mapAuthorDto(dto.author),
    spotName: dto.spot_name,
    fishingMode: dto.fishing_mode,
    participants: dto.participants.join(', '),
    targetSpecies: dto.target_species.join(', '),
    equipment: dto.equipment,
    initialBait: dto.initial_bait,
    currentBait: dto.current_bait,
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
    catchCount: dto.catch_count,
    biteCount: dto.bite_count,
    photoCount: dto.photo_count,
    reactionCount: dto.reaction_count,
    commentCount: dto.comment_count,
    viewerReaction: dto.viewer_reaction,
  };
}

export function mapTripFeedDto(dto: TripDto): TripFeedItem {
  return { ...mapTripDto(dto), coverPhotoId: dto.cover_photo_id, photoCount: dto.photo_count };
}

export function buildTripPagePath(cursor: string | null, limit: number, scope: FeedScope = 'community'): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set('cursor', cursor);
  // The feed endpoint is shared; `author=me` is what narrows it back to the signed-in
  // member, so the "Mine" view is the same query rather than a second endpoint.
  if (scope === 'mine') params.set('author', 'me');
  return `/api/v1/trips?${params.toString()}`;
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

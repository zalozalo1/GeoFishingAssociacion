import assert from 'node:assert/strict';
import test from 'node:test';

import type { FinishedTripInput } from '@/types/models';

import { ApiError } from './api-error';
import {
  assertRecoveredTripCreate,
  buildDeleteTripPath,
  buildTripPagePath,
  mapTripPageDto,
  serializeTripInput,
  shouldRecoverAmbiguousTripCreate,
  type TripDto,
  type TripWriteDto,
} from './trip-contract';

const input: FinishedTripInput = {
  spotName: '  Rioni bend  ',
  fishingMode: 'shore',
  latitude: 42.151,
  longitude: 42.716,
  participants: ' Ana, , Giorgi ',
  targetSpecies: 'Trout, Barbel',
  equipment: '  2.4 m spinning rod  ',
  bait: '  worm  ',
  currentBait: '  spinner  ',
  waterTemperature: 14,
  airTemperatureC: 18,
  windSpeedKph: 9,
  airPressureHpa: 1013,
  weatherSummary: ' Cloudy ',
  weatherDescription: '  ',
  weatherSource: ' Open-Meteo ',
  weatherObservedAt: '2026-08-20T08:00:00.000Z',
  catchRating: 4,
  catchReview: ' Productive morning ',
  notes: ' Clear water ',
  startedAt: '2026-08-20T08:00:00.000Z',
  endedAt: '2026-08-20T10:00:00.000Z',
};

const attemptedTrip = serializeTripInput(input);
const author = { id: '22222222-2222-4222-8222-222222222222', name: 'Ana' };
const recoveredTrip: TripDto = {
  id: '11111111-1111-4111-8111-111111111111',
  user_id: author.id,
  author,
  ...attemptedTrip,
  version: 1,
  updated_at: '2026-08-20T10:01:00.000Z',
  catch_count: 0,
  bite_count: 0,
  photo_count: 0,
  cover_photo_id: null,
  reaction_count: 0,
  comment_count: 0,
  viewer_reaction: null,
};

test('trip input serializes to the backend snake_case write contract', () => {
  const dto = serializeTripInput(input);
  assert.equal(dto.spot_name, 'Rioni bend');
  assert.deepEqual(dto.participants, ['Ana', 'Giorgi']);
  assert.deepEqual(dto.target_species, ['Trout', 'Barbel']);
  assert.equal(dto.initial_bait, 'worm');
  assert.equal(dto.current_bait, 'spinner');
  assert.equal(dto.weather_description, null);
  assert.equal(dto.weather_source, 'Open-Meteo');
  assert.equal(dto.finished_at, '2026-08-20T10:00:00.000Z');
  assert.ok(!('spotName' in dto));
});

test('an unrelated edit preserves distinct initial and current bait', () => {
  const dto = serializeTripInput({ ...input, spotName: 'Updated spot name' });
  assert.equal(dto.initial_bait, 'worm');
  assert.equal(dto.current_bait, 'spinner');
});

test('trip page path treats the backend cursor as opaque', () => {
  assert.equal(buildTripPagePath(null, 20), '/api/v1/trips?limit=20');
  const path = buildTripPagePath('2026/08+a?b=c', 8);
  assert.equal(path, '/api/v1/trips?limit=8&cursor=2026%2F08%2Ba%3Fb%3Dc');
});

test('the feed defaults to the shared journal and narrows only for the Mine view', () => {
  // The community feed must not send an author filter, or the shared journal silently
  // becomes a personal one again.
  assert.equal(buildTripPagePath(null, 20, 'community'), '/api/v1/trips?limit=20');
  assert.equal(buildTripPagePath(null, 20, 'mine'), '/api/v1/trips?limit=20&author=me');
  assert.equal(
    buildTripPagePath('opaque', 5, 'mine'),
    '/api/v1/trips?limit=5&cursor=opaque&author=me',
  );
});

test('trip delete sends both optimistic concurrency preconditions', () => {
  assert.equal(
    buildDeleteTripPath('11111111-1111-4111-8111-111111111111', 4, 7),
    '/api/v1/trips/11111111-1111-4111-8111-111111111111?version=4&photo_count=7',
  );
});

test('only a transport failure triggers ambiguous create recovery', () => {
  assert.equal(shouldRecoverAmbiguousTripCreate(0), true);
  assert.equal(shouldRecoverAmbiguousTripCreate(409), false);
  assert.equal(shouldRecoverAmbiguousTripCreate(201), false);
});

test('ambiguous create recovery accepts an exact canonical write-field match', () => {
  assert.equal(assertRecoveredTripCreate(recoveredTrip, attemptedTrip), recoveredTrip);
});

test('ambiguous create recovery rejects a difference in every canonical write field', () => {
  const mismatches = {
    spot_name: 'Different spot',
    fishing_mode: 'boat',
    latitude: 42.152,
    longitude: 42.717,
    participants: ['Different person'],
    target_species: ['Different species'],
    equipment: 'Different setup',
    initial_bait: 'different initial bait',
    current_bait: 'different current bait',
    water_temperature: 15,
    air_temperature_c: 19,
    wind_speed_kph: 10,
    air_pressure_hpa: 1014,
    weather_summary: 'Sunny',
    weather_description: 'Different conditions',
    weather_source: 'Different source',
    weather_observed_at: '2026-08-20T07:59:00.000Z',
    catch_rating: 3,
    catch_review: 'Different review',
    notes: 'Different notes',
    started_at: '2026-08-20T07:59:00.000Z',
    finished_at: '2026-08-20T10:01:00.000Z',
  } satisfies Record<keyof TripWriteDto, TripWriteDto[keyof TripWriteDto]>;

  for (const [field, value] of Object.entries(mismatches)) {
    const mismatchedTrip = { ...recoveredTrip, [field]: value };
    assert.throws(
      () => assertRecoveredTripCreate(mismatchedTrip, attemptedTrip),
      (error) => error instanceof ApiError
        && error.status === 409
        && /different data/i.test(error.message)
        && /reload/i.test(error.message),
      `expected ${field} mismatch to be rejected`,
    );
  }
});

test('trip page response maps counts, cover photo, cursor, and nullable finish time', () => {
  const trip: TripDto = {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: author.id,
    author,
    spot_name: 'Rioni bend',
    fishing_mode: 'shore',
    latitude: 42.151,
    longitude: 42.716,
    participants: ['Ana', 'Giorgi'],
    target_species: ['Trout'],
    equipment: 'Spinning rod',
    initial_bait: 'worm',
    current_bait: 'spinner',
    water_temperature: null,
    air_temperature_c: 18,
    wind_speed_kph: null,
    air_pressure_hpa: 1013,
    weather_summary: 'Cloudy',
    weather_description: null,
    weather_source: null,
    weather_observed_at: null,
    catch_rating: 4,
    catch_review: null,
    notes: null,
    started_at: '2026-08-20T08:00:00.000Z',
    finished_at: null,
    version: 3,
    updated_at: '2026-08-20T10:01:00.000Z',
    catch_count: 2,
    bite_count: 5,
    photo_count: 1,
    cover_photo_id: '33333333-3333-4333-8333-333333333333',
    reaction_count: 4,
    comment_count: 2,
    viewer_reaction: 'fish',
  };
  const result = mapTripPageDto({ items: [trip], next_cursor: 'next/opaque' });
  assert.equal(result.nextCursor, 'next/opaque');
  assert.equal(result.items[0]?.coverPhotoId, trip.cover_photo_id);
  assert.equal(result.items[0]?.photoCount, 1);
  assert.equal(result.items[0]?.catchCount, 2);
  assert.equal(result.items[0]?.participants, 'Ana, Giorgi');
  assert.equal(result.items[0]?.endedAt, trip.started_at);
  // A shared feed row carries its own author; the card must never fall back to the
  // signed-in member's name, which was correct only while trips were private.
  assert.deepEqual(result.items[0]?.author, author);
  assert.equal(result.items[0]?.reactionCount, 4);
  assert.equal(result.items[0]?.commentCount, 2);
  assert.equal(result.items[0]?.viewerReaction, 'fish');
});

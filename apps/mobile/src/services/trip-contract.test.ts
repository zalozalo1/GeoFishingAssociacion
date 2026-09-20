import assert from 'node:assert/strict';
import test from 'node:test';

import type { FinishedTripInput } from '@/types/models';

import { ApiError } from './api-error';
import {
  assertRecoveredTripCreate,
  buildDeleteTripPath,
  buildTripPagePath,
  buildTripPointsPath,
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
  participantIds: ['44444444-4444-4444-8444-444444444444'],
  targetSpecies: 'Trout, Barbel',
  equipment: '  2.4 m spinning rod  ',
  baits: ['  worm  ', 'Sweet corn', 'WORM', '  '],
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
// An author who has set no profile picture maps to a null image, not a missing key:
// every avatar call site reads the field, so it must always be present.
const mappedAuthor = { ...author, avatar: null };
const recoveredTrip: TripDto = {
  id: '11111111-1111-4111-8111-111111111111',
  user_id: author.id,
  author,
  ...attemptedTrip,
  participant_members: [{ id: '44444444-4444-4444-8444-444444444444', name: 'Giorgi' }],
  version: 1,
  updated_at: '2026-08-20T10:01:00.000Z',
  photo_count: 0,
  cover_photo_id: null,
  cover_content_type: null,
  reaction_count: 0,
  comment_count: 0,
  viewer_reaction: null,
};

test('trip input serializes to the backend snake_case write contract', () => {
  const dto = serializeTripInput(input);
  assert.equal(dto.spot_name, 'Rioni bend');
  assert.deepEqual(dto.participants, ['Ana', 'Giorgi']);
  assert.deepEqual(dto.participant_ids, ['44444444-4444-4444-8444-444444444444']);
  assert.deepEqual(dto.target_species, ['Trout', 'Barbel']);
  // Blanks are dropped and a repeated bait collapses case-insensitively, matching the
  // server's own normalization so an idempotent retry compares equal to what it stored.
  assert.deepEqual(dto.baits, ['worm', 'Sweet corn']);
  assert.equal(dto.weather_description, null);
  assert.equal(dto.weather_source, 'Open-Meteo');
  assert.equal(dto.finished_at, '2026-08-20T10:00:00.000Z');
  assert.ok(!('spotName' in dto));
});

test('an unrelated edit preserves every other write field', () => {
  const dto = serializeTripInput({ ...input, spotName: 'Updated spot name' });
  assert.equal(dto.spot_name, 'Updated spot name');
  assert.deepEqual(dto.baits, ['worm', 'Sweet corn']);
  assert.equal(dto.equipment, '2.4 m spinning rod');
});

test('an explicitly selected shared spot sends both concurrency fields', () => {
  const dto = serializeTripInput({
    ...input,
    spotId: '55555555-5555-4555-8555-555555555555',
    spotVersion: 7,
  });
  assert.equal(dto.spot_id, '55555555-5555-4555-8555-555555555555');
  assert.equal(dto.spot_version, 7);
  assert.throws(
    () => serializeTripInput({ ...input, spotId: '55555555-5555-4555-8555-555555555555' }),
    /selected together/i,
  );
});

test('a trip without a bait is rejected before it reaches the network', () => {
  assert.throws(() => serializeTripInput({ ...input, baits: ['  '] }), /at least one bait/i);
  assert.throws(
    () => serializeTripInput({ ...input, baits: Array.from({ length: 9 }, (_, i) => `Bait ${i}`) }),
    /at most 8 baits/i,
  );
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

test('the map asks for one window at a time, or for everything when it has none', () => {
  assert.equal(
    buildTripPointsPath({ south: 41, west: 44, north: 42, east: 45 }, 200),
    '/api/v1/trips/points?limit=200&north=42&south=41&east=45&west=44',
  );
  // No window is the fallback for a caller with no camera yet, not the ordinary case.
  assert.equal(buildTripPointsPath(null, 200), '/api/v1/trips/points?limit=200');
  // A window straddling the antimeridian is sent with its wrap intact: the API reads a
  // west edge east of the east edge as exactly that, and answers both halves.
  assert.match(
    buildTripPointsPath({ south: 5, west: 179, north: 15, east: -179 }, 50),
    /east=-179&west=179$/,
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
    participant_ids: ['55555555-5555-4555-8555-555555555555'],
    target_species: ['Different species'],
    equipment: 'Different setup',
    baits: ['different bait'],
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
  } satisfies Partial<Record<keyof TripWriteDto, TripWriteDto[keyof TripWriteDto]>>;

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
    spot_id: '55555555-5555-4555-8555-555555555555',
    spot_version: 3,
    spot: {
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Canonical Rioni access',
      latitude: 42.152,
      longitude: 42.717,
      version: 3,
    },
    fishing_mode: 'shore',
    latitude: 42.151,
    longitude: 42.716,
    participants: ['Ana', 'Giorgi'],
    participant_ids: [author.id],
    participant_members: [author],
    target_species: ['Trout'],
    equipment: 'Spinning rod',
    baits: ['worm', 'Sweet corn'],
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
    photo_count: 1,
    gallery_media_count: 0,
    cover_photo_id: '33333333-3333-4333-8333-333333333333',
    cover_content_type: 'image/jpeg',
    reaction_count: 4,
    comment_count: 2,
    viewer_reaction: 'fish',
  };
  const result = mapTripPageDto({ items: [trip], next_cursor: 'next/opaque' });
  assert.equal(result.nextCursor, 'next/opaque');
  assert.equal(result.items[0]?.coverPhotoId, trip.cover_photo_id);
  assert.equal(result.items[0]?.photoCount, 1);
  assert.equal(result.items[0]?.galleryMediaCount, 0);
  assert.equal(result.items[0]?.coverMediaKind, 'image');
  assert.deepEqual(result.items[0]?.baits, ['worm', 'Sweet corn']);
  assert.equal(result.items[0]?.participants, 'Ana, Giorgi');
  assert.deepEqual(result.items[0]?.participantMembers, [mappedAuthor]);
  assert.equal(result.items[0]?.endedAt, trip.started_at);
  // A shared feed row carries its own author; the card must never fall back to the
  // signed-in member's name, which was correct only while trips were private.
  assert.deepEqual(result.items[0]?.author, mappedAuthor);
  assert.equal(result.items[0]?.reactionCount, 4);
  assert.equal(result.items[0]?.commentCount, 2);
  assert.equal(result.items[0]?.viewerReaction, 'fish');
  assert.equal(result.items[0]?.spotName, 'Rioni bend');
  assert.deepEqual(result.items[0]?.spot, {
    id: '55555555-5555-4555-8555-555555555555',
    name: 'Canonical Rioni access',
    latitude: 42.152,
    longitude: 42.717,
    version: 3,
  });
});

test('a video cover is reported as one so a feed card badges it instead of decoding it', () => {
  const trip: TripDto = {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: author.id,
    author,
    spot_name: 'Rioni bend',
    fishing_mode: 'shore',
    latitude: 42.151,
    longitude: 42.716,
    participants: [],
    participant_ids: [],
    participant_members: [],
    target_species: [],
    equipment: 'Spinning rod',
    baits: ['worm'],
    water_temperature: null,
    air_temperature_c: null,
    wind_speed_kph: null,
    air_pressure_hpa: null,
    weather_summary: null,
    weather_description: null,
    weather_source: null,
    weather_observed_at: null,
    catch_rating: null,
    catch_review: null,
    notes: null,
    started_at: '2026-08-20T08:00:00.000Z',
    finished_at: '2026-08-20T10:00:00.000Z',
    version: 1,
    updated_at: '2026-08-20T10:01:00.000Z',
    photo_count: 1,
    cover_photo_id: '33333333-3333-4333-8333-333333333333',
    cover_content_type: 'video/mp4',
    reaction_count: 0,
    comment_count: 0,
    viewer_reaction: null,
  };
  assert.equal(mapTripPageDto({ items: [trip], next_cursor: null }).items[0]?.coverMediaKind, 'video');
  // A trip with no media at all has no cover to classify, and must not be called a video.
  const empty = { ...trip, cover_photo_id: null, cover_content_type: null, photo_count: 0 };
  assert.equal(mapTripPageDto({ items: [empty], next_cursor: null }).items[0]?.coverMediaKind, 'image');
});

test('a pre-multi-bait response still renders, reading the retired joined spelling', () => {
  const legacy = {
    id: '11111111-1111-4111-8111-111111111111',
    user_id: author.id,
    author,
    spot_name: 'Rioni bend',
    fishing_mode: 'shore',
    latitude: 42.151,
    longitude: 42.716,
    participants: ['Ana'],
    target_species: [],
    equipment: 'Spinning rod',
    bait: 'worm, sweet corn',
    water_temperature: null,
    air_temperature_c: null,
    wind_speed_kph: null,
    air_pressure_hpa: null,
    weather_summary: null,
    weather_description: null,
    weather_source: null,
    weather_observed_at: null,
    catch_rating: null,
    catch_review: null,
    notes: null,
    started_at: '2026-08-20T08:00:00.000Z',
    finished_at: '2026-08-20T10:00:00.000Z',
    version: 1,
    updated_at: '2026-08-20T10:01:00.000Z',
    photo_count: 0,
    cover_photo_id: null,
    reaction_count: 0,
    comment_count: 0,
    viewer_reaction: null,
  } as unknown as TripDto;
  const mapped = mapTripPageDto({ items: [legacy], next_cursor: null }).items[0];
  assert.deepEqual(mapped?.baits, ['worm', 'sweet corn']);
  assert.deepEqual(mapped?.participantMembers, []);
});

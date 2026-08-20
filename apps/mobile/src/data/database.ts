import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';

import type { CatchRecord, DeleteTripResult, FinishedTripInput, PhotoRecord, Trip, TripInput,
  TripDetails, TripEvent, TripFeedItem } from '@/types/models';
import type { EntityKind, OutboxMutation, PhotoSyncPayload, SyncChange } from '@/types/sync';
import { conflictRebaseVersion, replacementOperationId } from '@/services/sync-ack';

const DATABASE_NAME = 'geofishing.db';
const CURRENT_SCHEMA_VERSION = 6;
let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;

const migrationV1 = `
CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, spot_name TEXT NOT NULL,
  fishing_mode TEXT NOT NULL CHECK (fishing_mode IN ('shore','boat')),
  participants TEXT NOT NULL DEFAULT '', target_species TEXT NOT NULL DEFAULT '', equipment TEXT NOT NULL,
  initial_bait TEXT NOT NULL, current_bait TEXT NOT NULL, water_temperature REAL, notes TEXT NOT NULL DEFAULT '',
  latitude REAL NOT NULL, longitude REAL NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('active','finished')), updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_trips_user_started ON trips(user_id, started_at DESC);
CREATE TABLE IF NOT EXISTS catches (
  id TEXT PRIMARY KEY NOT NULL, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  species TEXT NOT NULL, weight REAL, length REAL, bait TEXT NOT NULL, equipment TEXT NOT NULL,
  latitude REAL NOT NULL, longitude REAL NOT NULL, photo_id TEXT, occurred_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_catches_trip ON catches(trip_id, occurred_at DESC);
CREATE TABLE IF NOT EXISTS trip_events (
  id TEXT PRIMARY KEY NOT NULL, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('bite','bait_change','note','photo')), value TEXT NOT NULL DEFAULT '',
  latitude REAL NOT NULL, longitude REAL NOT NULL, occurred_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_events_trip ON trip_events(trip_id, occurred_at DESC);
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY NOT NULL, trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  catch_id TEXT REFERENCES catches(id) ON DELETE SET NULL, local_uri TEXT NOT NULL, mime_type TEXT NOT NULL,
  byte_size INTEGER, remote_key TEXT, upload_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (upload_status IN ('pending','uploaded')), created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS outbox (
  operation_id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, entity_id TEXT NOT NULL,
  version INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL,
  changed_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_user_due ON outbox(user_id, next_attempt_at, changed_at);
`;

const migrationV2 = `
ALTER TABLE trips ADD COLUMN air_pressure_hpa REAL
  CHECK (air_pressure_hpa IS NULL OR air_pressure_hpa BETWEEN 800 AND 1100);
ALTER TABLE trips ADD COLUMN weather_summary TEXT;
ALTER TABLE trips ADD COLUMN weather_source TEXT;
ALTER TABLE trips ADD COLUMN weather_observed_at TEXT;
`;

const migrationV3 = `
ALTER TABLE trips ADD COLUMN catch_rating INTEGER
  CHECK (catch_rating IS NULL OR (typeof(catch_rating) = 'integer' AND catch_rating BETWEEN 1 AND 5));
ALTER TABLE trips ADD COLUMN catch_review TEXT
  CHECK (catch_review IS NULL OR length(catch_review) <= 2000);
`;

const migrationV4 = `
UPDATE trips
SET ended_at = COALESCE(ended_at, started_at), status = 'finished'
WHERE ended_at IS NULL OR status = 'active';
`;

const migrationV5 = `
ALTER TABLE trips ADD COLUMN air_temperature_c REAL
  CHECK (air_temperature_c IS NULL OR air_temperature_c BETWEEN -100 AND 70);
ALTER TABLE trips ADD COLUMN wind_speed_kph REAL
  CHECK (wind_speed_kph IS NULL OR wind_speed_kph BETWEEN 0 AND 500);
`;

const migrationV6 = `
ALTER TABLE trips ADD COLUMN weather_description TEXT
  CHECK (weather_description IS NULL OR length(weather_description) <= 1000);
`;

async function migrate(db: SQLite.SQLiteDatabase): Promise<void> {
  const result = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = result?.user_version ?? 0;
  if (version > CURRENT_SCHEMA_VERSION) throw new Error('This app cannot open a newer journal database');
  if (version < 1) {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync(migrationV1);
      await db.execAsync('PRAGMA user_version = 1');
      await db.execAsync('COMMIT');
      version = 1;
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  }
  if (version < 2) {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync(migrationV2);
      await db.execAsync('PRAGMA user_version = 2');
      await db.execAsync('COMMIT');
      version = 2;
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  }
  if (version < 3) {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync(migrationV3);
      await db.execAsync('PRAGMA user_version = 3');
      await db.execAsync('COMMIT');
      version = 3;
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  }
  if (version < 4) {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync(migrationV4);
      await db.execAsync('PRAGMA user_version = 4');
      await db.execAsync('COMMIT');
      version = 4;
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  }
  if (version < 5) {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync(migrationV5);
      await db.execAsync('PRAGMA user_version = 5');
      await db.execAsync('COMMIT');
      version = 5;
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  }
  if (version < 6) {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync(migrationV6);
      await db.execAsync('PRAGMA user_version = 6');
      await db.execAsync('COMMIT');
      version = 6;
    } catch (error) {
      await db.execAsync('ROLLBACK');
      throw error;
    }
  }
  // Add future `if (version < N)` ALTER-only migrations here. Never wipe the journal.
}

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  databasePromise ??= SQLite.openDatabaseAsync(DATABASE_NAME).then(async (db) => {
    await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    await migrate(db);
    return db;
  });
  return databasePromise;
}

export async function initializeDatabase(): Promise<void> { await getDatabase(); }

const listFromText = (value: string): string[] => value.split(',').map((item) => item.trim()).filter(Boolean);
const detailsForEvent = (type: TripEvent['type'], value: string): Record<string, unknown> =>
  type === 'bait_change' ? { bait: value } : type === 'note' ? { text: value } : {};

const tripPayload = (trip: Trip) => ({
  kind: 'trip' as const, spot_name: trip.spotName, fishing_mode: trip.fishingMode,
  latitude: trip.latitude, longitude: trip.longitude, participants: listFromText(trip.participants),
  target_species: listFromText(trip.targetSpecies), equipment: trip.equipment,
  initial_bait: trip.initialBait, current_bait: trip.currentBait,
  water_temperature: trip.waterTemperature, air_temperature_c: trip.airTemperatureC,
  wind_speed_kph: trip.windSpeedKph, air_pressure_hpa: trip.airPressureHpa,
  weather_summary: trip.weatherSummary, weather_description: trip.weatherDescription,
  weather_source: trip.weatherSource,
  weather_observed_at: trip.weatherObservedAt, catch_rating: trip.catchRating,
  catch_review: trip.catchReview, notes: trip.notes || null,
  started_at: trip.startedAt, finished_at: trip.endedAt,
});

const catchPayload = (item: CatchRecord) => ({
  kind: 'catch' as const, trip_id: item.tripId, species: item.species, weight_kg: item.weight,
  length_cm: item.length, bait: item.bait, equipment: item.equipment,
  latitude: item.latitude, longitude: item.longitude, caught_at: item.occurredAt,
});

const eventPayload = (event: TripEvent) => ({
  kind: 'event' as const, trip_id: event.tripId, event_type: event.type,
  latitude: event.latitude, longitude: event.longitude, details: detailsForEvent(event.type, event.value),
  occurred_at: event.occurredAt,
});

const photoPayload = (photo: PhotoRecord): PhotoSyncPayload => ({
  kind: 'photo' as const, trip_id: photo.tripId, catch_id: photo.catchId,
  captured_at: photo.createdAt,
});

async function enqueue(db: SQLite.SQLiteDatabase, userId: string, entityId: string, version: number,
  payload: Record<string, unknown> & { kind: EntityKind }, deleted = false,
  changedAt?: string): Promise<void> {
  const now = changedAt ?? new Date().toISOString();
  const pending = await db.getFirstAsync<{ operation_id: string; version: number }>(
    'SELECT operation_id,version FROM outbox WHERE user_id=? AND entity_id=? ORDER BY version DESC LIMIT 1', userId, entityId);
  if (pending) {
    await db.runAsync(`UPDATE outbox SET operation_id=?,version=?,deleted=?,payload=?,changed_at=?,next_attempt_at=?,
      attempts=0,last_error=NULL WHERE operation_id=?`, replacementOperationId(pending.operation_id, randomUUID), Math.max(version, pending.version), deleted ? 1 : 0,
      JSON.stringify(payload), now, now, pending.operation_id);
  } else {
    await db.runAsync(`INSERT INTO outbox
      (operation_id,user_id,entity_id,version,deleted,payload,changed_at,next_attempt_at)
      VALUES (?,?,?,?,?,?,?,?)`, randomUUID(), userId, entityId, version, deleted ? 1 : 0,
      JSON.stringify(payload), now, now);
  }
}

async function upsertTrip(db: SQLite.SQLiteDatabase, trip: Trip): Promise<void> {
  await db.runAsync(`INSERT INTO trips
    (id,user_id,spot_name,fishing_mode,participants,target_species,equipment,initial_bait,current_bait,
      water_temperature,air_temperature_c,wind_speed_kph,notes,latitude,longitude,started_at,ended_at,status,updated_at,version,
      air_pressure_hpa,weather_summary,weather_description,weather_source,weather_observed_at,catch_rating,catch_review)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id,spot_name=excluded.spot_name,
    fishing_mode=excluded.fishing_mode,participants=excluded.participants,target_species=excluded.target_species,
    equipment=excluded.equipment,initial_bait=excluded.initial_bait,current_bait=excluded.current_bait,
    water_temperature=excluded.water_temperature,air_temperature_c=excluded.air_temperature_c,
    wind_speed_kph=excluded.wind_speed_kph,notes=excluded.notes,latitude=excluded.latitude,
    longitude=excluded.longitude,started_at=excluded.started_at,ended_at=excluded.ended_at,
    status=excluded.status,updated_at=excluded.updated_at,version=excluded.version,
    air_pressure_hpa=excluded.air_pressure_hpa,weather_summary=excluded.weather_summary,
    weather_description=excluded.weather_description,
    weather_source=excluded.weather_source,weather_observed_at=excluded.weather_observed_at,
    catch_rating=excluded.catch_rating,catch_review=excluded.catch_review
    WHERE excluded.version>=trips.version`, trip.id, trip.userId, trip.spotName, trip.fishingMode,
    trip.participants, trip.targetSpecies, trip.equipment, trip.initialBait, trip.currentBait,
    trip.waterTemperature, trip.airTemperatureC, trip.windSpeedKph, trip.notes,
    trip.latitude, trip.longitude, trip.startedAt, trip.endedAt,
    'finished', trip.updatedAt, trip.version, trip.airPressureHpa, trip.weatherSummary,
    trip.weatherDescription, trip.weatherSource, trip.weatherObservedAt, trip.catchRating, trip.catchReview);
}

function normalizedIsoDate(value: string, fieldName: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error(`${fieldName} must be a valid date`);
  return new Date(timestamp).toISOString();
}

function validateTripInput(input: TripInput): void {
  const participants = listFromText(input.participants); const targets = listFromText(input.targetSpecies);
  if (!input.spotName.trim() || input.spotName.trim().length > 200) throw new Error('Spot name must be 1-200 characters');
  if (participants.length > 50) throw new Error('Use no more than 50 participants');
  if (targets.length > 100) throw new Error('Use no more than 100 target species');
  if (!input.equipment.trim() || input.equipment.trim().length > 500) throw new Error('Setup must be 1-500 characters');
  if (!input.bait.trim() || input.bait.trim().length > 200) throw new Error('Bait must be 1-200 characters');
  if (input.notes.length > 5000) throw new Error('Notes must be at most 5,000 characters');
  if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude) || input.latitude < -90 || input.latitude > 90 || input.longitude < -180 || input.longitude > 180) throw new Error('GPS coordinates are outside valid ranges');
  if (input.waterTemperature != null && (!Number.isFinite(input.waterTemperature) || input.waterTemperature < -5 || input.waterTemperature > 60)) throw new Error('Water temperature must be between -5 and 60 C');
  if (input.airTemperatureC != null && (!Number.isFinite(input.airTemperatureC) || input.airTemperatureC < -100 || input.airTemperatureC > 70)) throw new Error('Air temperature must be between -100 and 70 C');
  if (input.windSpeedKph != null && (!Number.isFinite(input.windSpeedKph) || input.windSpeedKph < 0 || input.windSpeedKph > 500)) throw new Error('Wind speed must be between 0 and 500 km/h');
  if (input.airPressureHpa != null && (!Number.isFinite(input.airPressureHpa) || input.airPressureHpa < 800 || input.airPressureHpa > 1100)) throw new Error('Air pressure must be between 800 and 1,100 hPa');
  if (input.weatherSummary != null && input.weatherSummary.length > 500) throw new Error('Weather summary must be at most 500 characters');
  if (input.weatherDescription != null && input.weatherDescription.length > 1000) throw new Error('Weather description must be at most 1,000 characters');
  if (input.weatherSource != null && input.weatherSource.length > 200) throw new Error('Weather source must be at most 200 characters');
  if (input.weatherObservedAt != null) normalizedIsoDate(input.weatherObservedAt, 'Weather observation time');
  if (input.catchRating != null && (!Number.isInteger(input.catchRating) || input.catchRating < 1 || input.catchRating > 5)) throw new Error('Catch rating must be an integer from 1 to 5');
  if (input.catchReview != null && input.catchReview.length > 2000) throw new Error('Catch review must be at most 2,000 characters');
}

function buildTrip(userId: string, input: TripInput, startedAt: string, endedAt: string): Trip {
  const updatedAt = new Date().toISOString();
  return { id: randomUUID(), userId, spotName: input.spotName.trim(), fishingMode: input.fishingMode,
    participants: input.participants.trim(), targetSpecies: input.targetSpecies.trim(), equipment: input.equipment.trim(),
    initialBait: input.bait.trim(), currentBait: input.bait.trim(), waterTemperature: input.waterTemperature ?? null,
    airTemperatureC: input.airTemperatureC ?? null, windSpeedKph: input.windSpeedKph ?? null,
    airPressureHpa: input.airPressureHpa ?? null, weatherSummary: input.weatherSummary?.trim() || null,
    weatherDescription: input.weatherDescription?.trim() || null,
    weatherSource: input.weatherSource?.trim() || null,
    weatherObservedAt: input.weatherObservedAt == null ? null : normalizedIsoDate(input.weatherObservedAt, 'Weather observation time'),
    catchRating: input.catchRating ?? null, catchReview: input.catchReview?.trim() || null,
    notes: input.notes.trim(), latitude: input.latitude, longitude: input.longitude, startedAt, endedAt,
    updatedAt, version: 1 };
}

export async function createFinishedTrip(userId: string, input: FinishedTripInput): Promise<Trip> {
  validateTripInput(input);
  const startedAt = normalizedIsoDate(input.startedAt, 'Start time');
  const endedAt = normalizedIsoDate(input.endedAt, 'End time');
  if (Date.parse(endedAt) < Date.parse(startedAt)) throw new Error('End time must be on or after start time');
  if (Date.parse(endedAt) > Date.now()) throw new Error('End time cannot be in the future');
  const db = await getDatabase();
  const trip = buildTrip(userId, input, startedAt, endedAt);
  await db.withTransactionAsync(async () => {
    await upsertTrip(db, trip);
    await enqueue(db, userId, trip.id, trip.version, tripPayload(trip));
  });
  return trip;
}

export async function updateFinishedTrip(id: string, userId: string, input: FinishedTripInput): Promise<Trip> {
  validateTripInput(input);
  const startedAt = normalizedIsoDate(input.startedAt, 'Start time');
  const endedAt = normalizedIsoDate(input.endedAt, 'End time');
  if (Date.parse(endedAt) < Date.parse(startedAt)) throw new Error('End time must be on or after start time');
  if (Date.parse(endedAt) > Date.now()) throw new Error('End time cannot be in the future');
  const db = await getDatabase();
  const existing = await getTrip(id, userId);
  if (!existing) throw new Error('Trip not found');
  const updated: Trip = {
    ...existing,
    spotName: input.spotName.trim(), fishingMode: input.fishingMode,
    participants: input.participants.trim(), targetSpecies: input.targetSpecies.trim(),
    equipment: input.equipment.trim(), initialBait: input.bait.trim(), currentBait: input.bait.trim(),
    waterTemperature: input.waterTemperature ?? null, airTemperatureC: input.airTemperatureC ?? null,
    windSpeedKph: input.windSpeedKph ?? null, airPressureHpa: input.airPressureHpa ?? null,
    weatherSummary: input.weatherSummary?.trim() || null,
    weatherDescription: input.weatherDescription?.trim() || null,
    weatherSource: input.weatherSource?.trim() || null,
    weatherObservedAt: input.weatherObservedAt == null
      ? null
      : normalizedIsoDate(input.weatherObservedAt, 'Weather observation time'),
    catchRating: input.catchRating ?? null, catchReview: input.catchReview?.trim() || null,
    notes: input.notes.trim(), latitude: input.latitude, longitude: input.longitude,
    startedAt, endedAt, updatedAt: new Date().toISOString(), version: existing.version + 1,
  };
  await db.withTransactionAsync(async () => {
    await upsertTrip(db, updated);
    await enqueue(db, userId, updated.id, updated.version, tripPayload(updated));
  });
  return updated;
}

type TripRow = { id:string;user_id:string;spot_name:string;fishing_mode:'shore'|'boat';participants:string;
  target_species:string;equipment:string;initial_bait:string;current_bait:string;water_temperature:number|null;
  air_temperature_c:number|null;wind_speed_kph:number|null;
  air_pressure_hpa:number|null;weather_summary:string|null;weather_description:string|null;
  weather_source:string|null;weather_observed_at:string|null;
  catch_rating:number|null;catch_review:string|null;
  notes:string;latitude:number;longitude:number;started_at:string;ended_at:string;status:string;
  updated_at:string;version:number;catch_count?:number;bite_count?:number;cover_photo_uri?:string|null;
  photo_count?:number };
const mapTrip = (r: TripRow): Trip => ({ id:r.id,userId:r.user_id,spotName:r.spot_name,fishingMode:r.fishing_mode,
  participants:r.participants,targetSpecies:r.target_species,equipment:r.equipment,initialBait:r.initial_bait,
  currentBait:r.current_bait,waterTemperature:r.water_temperature,airTemperatureC:r.air_temperature_c,
  windSpeedKph:r.wind_speed_kph,airPressureHpa:r.air_pressure_hpa,
  weatherSummary:r.weather_summary,weatherDescription:r.weather_description,
  weatherSource:r.weather_source,weatherObservedAt:r.weather_observed_at,
  catchRating:r.catch_rating,catchReview:r.catch_review,notes:r.notes,latitude:r.latitude,
  longitude:r.longitude,startedAt:r.started_at,endedAt:r.ended_at,updatedAt:r.updated_at,
  version:r.version,catchCount:r.catch_count??0,biteCount:r.bite_count??0 });
const tripSelect = `SELECT t.*,(SELECT COUNT(*) FROM catches c WHERE c.trip_id=t.id) catch_count,
  (SELECT COUNT(*) FROM trip_events e WHERE e.trip_id=t.id AND e.type='bite') bite_count FROM trips t`;

export async function listTrips(userId: string): Promise<Trip[]> {
  return (await (await getDatabase()).getAllAsync<TripRow>(`${tripSelect} WHERE t.user_id=? ORDER BY started_at DESC`, userId)).map(mapTrip);
}
export async function listTripFeedItems(userId: string): Promise<TripFeedItem[]> {
  const rows = await (await getDatabase()).getAllAsync<TripRow>(`SELECT t.*,
    (SELECT COUNT(*) FROM catches c WHERE c.trip_id=t.id) catch_count,
    (SELECT COUNT(*) FROM trip_events e WHERE e.trip_id=t.id AND e.type='bite') bite_count,
    (SELECT NULLIF(p.local_uri,'') FROM photos p WHERE p.trip_id=t.id AND p.local_uri<>''
      ORDER BY p.created_at DESC,p.id DESC LIMIT 1) cover_photo_uri,
    (SELECT COUNT(*) FROM photos p WHERE p.trip_id=t.id) photo_count
    FROM trips t WHERE t.user_id=? ORDER BY t.started_at DESC`, userId);
  return rows.map((row) => ({ ...mapTrip(row), coverPhotoUri: row.cover_photo_uri ?? null,
    photoCount: row.photo_count ?? 0 }));
}
export async function getTrip(id:string,userId:string):Promise<Trip|null>{const row=await(await getDatabase()).getFirstAsync<TripRow>(`${tripSelect} WHERE t.id=? AND t.user_id=?`,id,userId);return row?mapTrip(row):null;}

export async function deleteTrip(id: string, userId: string): Promise<DeleteTripResult> {
  const db = await getDatabase();
  let result: DeleteTripResult | null = null;
  const localPhotoUris: string[] = [];
  await db.withTransactionAsync(async () => {
    const tripRow = await db.getFirstAsync<TripRow>('SELECT * FROM trips WHERE id=? AND user_id=?', id, userId);
    if (!tripRow) throw new Error('Trip not found');
    const trip = mapTrip(tripRow);
    const photoRows = await db.getAllAsync<Record<string, unknown>>(
      'SELECT * FROM photos WHERE trip_id=? ORDER BY created_at,id', id);
    localPhotoUris.push(...photoRows.map((row) => String(row.local_uri ?? '')).filter(Boolean));
    const eventRows = await db.getAllAsync<Record<string, unknown>>(
      'SELECT * FROM trip_events WHERE trip_id=? ORDER BY occurred_at,id', id);
    const catchRows = await db.getAllAsync<Record<string, unknown>>(
      'SELECT * FROM catches WHERE trip_id=? ORDER BY occurred_at,id', id);
    const deletionStartedAt = Date.now();
    let order = 0;
    const changedAt = () => new Date(deletionStartedAt + order++).toISOString();

    // The API requires live parents while validating tombstones. Photos precede catches,
    // and every descendant precedes the trip. enqueue() coalesces any pending local edit.
    for (const row of photoRows) {
      const photo = mapPhoto(row);
      await enqueue(db, userId, photo.id, photo.version + 1, photoPayload(photo), true, changedAt());
    }
    for (const row of eventRows) {
      const event: TripEvent = { id:String(row.id),tripId:String(row.trip_id),type:row.type as TripEvent['type'],
        value:String(row.value),latitude:Number(row.latitude),longitude:Number(row.longitude),
        occurredAt:String(row.occurred_at),version:Number(row.version) };
      await enqueue(db, userId, event.id, event.version + 1, eventPayload(event), true, changedAt());
    }
    for (const row of catchRows) {
      const item: CatchRecord = { id:String(row.id),tripId:String(row.trip_id),species:String(row.species),
        weight:row.weight==null?null:Number(row.weight),length:row.length==null?null:Number(row.length),
        bait:String(row.bait),equipment:String(row.equipment),latitude:Number(row.latitude),
        longitude:Number(row.longitude),photoId:row.photo_id==null?null:String(row.photo_id),
        occurredAt:String(row.occurred_at),updatedAt:String(row.updated_at),version:Number(row.version) };
      await enqueue(db, userId, item.id, item.version + 1, catchPayload(item), true, changedAt());
    }
    await enqueue(db, userId, trip.id, trip.version + 1, tripPayload(trip), true, changedAt());
    const deletion = await db.runAsync('DELETE FROM trips WHERE id=? AND user_id=?', id, userId);
    if (deletion.changes !== 1) throw new Error('Trip not found');
    result = { tripId: id, catchCount: catchRows.length, eventCount: eventRows.length,
      photoCount: photoRows.length };
  });
  if (!result) throw new Error('Trip could not be deleted');
  const journalPhotosUri = new Directory(Paths.document, 'journal-photos').uri;
  for (const uri of localPhotoUris) {
    if (!uri.startsWith(journalPhotosUri)) continue;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch { /* The database deletion is authoritative; orphan cleanup is best effort. */ }
  }
  return result;
}

export async function savePhoto(userId:string,photo:PhotoRecord):Promise<void>{const db=await getDatabase();await db.withTransactionAsync(async()=>{
  await db.runAsync(`INSERT INTO photos VALUES (?,?,?,?,?,?,?,?,?,?)`,photo.id,photo.tripId,photo.catchId,photo.localUri,photo.mimeType,photo.byteSize,photo.remoteKey,photo.uploadStatus,photo.createdAt,photo.version);
  await enqueue(db,userId,photo.id,photo.version,photoPayload(photo));});}
export async function attachPhotoToCatch(photoId:string,catchId:string):Promise<void>{await(await getDatabase()).runAsync('UPDATE photos SET catch_id=? WHERE id=?',catchId,photoId);}

export async function getPendingPhotos(userId:string):Promise<PhotoRecord[]>{const rows=await(await getDatabase()).getAllAsync<Record<string,unknown>>(`SELECT p.* FROM photos p JOIN trips t ON t.id=p.trip_id WHERE t.user_id=? AND p.upload_status='pending' ORDER BY p.created_at LIMIT 5`,userId);return rows.map(mapPhoto);}
export async function markPhotoUploaded(id:string,remoteKey:string):Promise<void>{await(await getDatabase()).runAsync(`UPDATE photos SET upload_status='uploaded',remote_key=? WHERE id=?`,remoteKey,id);}
export async function setPhotoLocalUri(id:string,localUri:string):Promise<void>{await(await getDatabase()).runAsync('UPDATE photos SET local_uri=? WHERE id=?',localUri,id);}

const mapPhoto=(r:Record<string,unknown>):PhotoRecord=>({id:String(r.id),tripId:String(r.trip_id),catchId:r.catch_id==null?null:String(r.catch_id),localUri:String(r.local_uri),mimeType:String(r.mime_type),byteSize:r.byte_size==null?null:Number(r.byte_size),remoteKey:r.remote_key==null?null:String(r.remote_key),uploadStatus:r.upload_status as PhotoRecord['uploadStatus'],createdAt:String(r.created_at),version:Number(r.version)});

export async function getTripDetails(id:string,userId:string):Promise<TripDetails|null>{const db=await getDatabase();const trip=await getTrip(id,userId);if(!trip)return null;
  const catchRows=await db.getAllAsync<Record<string,unknown>>('SELECT * FROM catches WHERE trip_id=? ORDER BY occurred_at DESC',id);
  const eventRows=await db.getAllAsync<Record<string,unknown>>('SELECT * FROM trip_events WHERE trip_id=? ORDER BY occurred_at DESC',id);
  const photoRows=await db.getAllAsync<Record<string,unknown>>('SELECT * FROM photos WHERE trip_id=? ORDER BY created_at DESC',id);
  return{trip,catches:catchRows.map(r=>({id:String(r.id),tripId:String(r.trip_id),species:String(r.species),weight:r.weight==null?null:Number(r.weight),length:r.length==null?null:Number(r.length),bait:String(r.bait),equipment:String(r.equipment),latitude:Number(r.latitude),longitude:Number(r.longitude),photoId:r.photo_id==null?null:String(r.photo_id),occurredAt:String(r.occurred_at),updatedAt:String(r.updated_at),version:Number(r.version)})),
    events:eventRows.map(r=>({id:String(r.id),tripId:String(r.trip_id),type:r.type as TripEvent['type'],value:String(r.value),latitude:Number(r.latitude),longitude:Number(r.longitude),occurredAt:String(r.occurred_at),version:Number(r.version)})),photos:photoRows.map(mapPhoto)};}

export async function getSummary(userId:string):Promise<{totalTrips:number;totalCatches:number;pendingChanges:number}>{const row=await(await getDatabase()).getFirstAsync<{trips:number;catches:number;pending:number}>(`SELECT (SELECT COUNT(*) FROM trips WHERE user_id=?) trips,(SELECT COUNT(*) FROM catches c JOIN trips t ON t.id=c.trip_id WHERE t.user_id=?) catches,(SELECT COUNT(*) FROM outbox WHERE user_id=?) pending`,userId,userId,userId);return{totalTrips:row?.trips??0,totalCatches:row?.catches??0,pendingChanges:row?.pending??0};}
export async function getMeta(key:string):Promise<string|null>{return(await(await getDatabase()).getFirstAsync<{value:string}>('SELECT value FROM app_meta WHERE key=?',key))?.value??null;}
export async function setMeta(key:string,value:string):Promise<void>{await(await getDatabase()).runAsync('INSERT INTO app_meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',key,value);}

export async function getDueMutations(userId:string,limit=50):Promise<OutboxMutation[]>{const rows=await(await getDatabase()).getAllAsync<Record<string,unknown>>('SELECT * FROM outbox WHERE user_id=? AND next_attempt_at<=? ORDER BY changed_at LIMIT ?',userId,new Date().toISOString(),limit);return rows.map(r=>({operationId:String(r.operation_id),entityId:String(r.entity_id),version:Number(r.version),deleted:Number(r.deleted)===1,payload:JSON.parse(String(r.payload)) as OutboxMutation['payload'],changedAt:String(r.changed_at),attempts:Number(r.attempts)}));}
export async function acknowledgeMutations(ids:string[]):Promise<void>{if(!ids.length)return;await(await getDatabase()).runAsync(`DELETE FROM outbox WHERE operation_id IN (${ids.map(()=>'?').join(',')})`,...ids);}
export function nextRetryDate(attempts:number,now=Date.now()):string{const seconds=Math.min(21600,5*2**Math.min(attempts,12));return new Date(now+seconds*1000).toISOString();}
export async function markMutationsFailed(items:OutboxMutation[],error:string):Promise<void>{const db=await getDatabase();await db.withTransactionAsync(async()=>{for(const item of items)await db.runAsync('UPDATE outbox SET attempts=attempts+1,next_attempt_at=?,last_error=? WHERE operation_id=?',nextRetryDate(item.attempts+1),error.slice(0,500),item.operationId);});}

export async function rebaseConflicts(items: { operation_id: string; server_version: number | null }[]): Promise<void> {
  const db = await getDatabase(); const rebasedAt = Date.now(); let order = 0;
  await db.withTransactionAsync(async () => {
    for (const item of items) {
      const now = new Date(rebasedAt + order++).toISOString();
      if (item.server_version == null) {
        await db.runAsync('UPDATE outbox SET last_error=?,next_attempt_at=? WHERE operation_id=?',
          'Server conflict requires review', nextRetryDate(6), item.operation_id);
      } else {
        await db.runAsync(`UPDATE outbox SET version=?,changed_at=?,next_attempt_at=?,attempts=0,
          last_error='Rebased after server conflict' WHERE operation_id=?`,
          conflictRebaseVersion(item.server_version)!, now, now, item.operation_id);
      }
    }
  });
}

export async function applyRemoteChanges(changes:SyncChange[],userId:string):Promise<void>{const db=await getDatabase();await db.withTransactionAsync(async()=>{for(const change of changes){const p=change.payload;const kind=p.kind;
    if(change.deleted){const table=kind==='trip'?'trips':kind==='catch'?'catches':kind==='event'?'trip_events':'photos';await db.runAsync(`DELETE FROM ${table} WHERE id=?`,change.entity_id);continue;}
    if(kind==='trip'){const started=String(p.started_at);const finished=p.finished_at==null?started:String(p.finished_at);await upsertTrip(db,{id:change.entity_id,userId,spotName:String(p.spot_name),fishingMode:p.fishing_mode as Trip['fishingMode'],participants:Array.isArray(p.participants)?p.participants.join(', '):'',targetSpecies:Array.isArray(p.target_species)?p.target_species.join(', '):'',equipment:String(p.equipment),initialBait:String(p.initial_bait),currentBait:String(p.current_bait),waterTemperature:p.water_temperature==null?null:Number(p.water_temperature),airTemperatureC:p.air_temperature_c==null?null:Number(p.air_temperature_c),windSpeedKph:p.wind_speed_kph==null?null:Number(p.wind_speed_kph),airPressureHpa:p.air_pressure_hpa==null?null:Number(p.air_pressure_hpa),weatherSummary:p.weather_summary==null?null:String(p.weather_summary),weatherDescription:p.weather_description==null?null:String(p.weather_description),weatherSource:p.weather_source==null?null:String(p.weather_source),weatherObservedAt:p.weather_observed_at==null?null:String(p.weather_observed_at),catchRating:p.catch_rating==null?null:Number(p.catch_rating),catchReview:p.catch_review==null?null:String(p.catch_review),notes:p.notes==null?'':String(p.notes),latitude:Number(p.latitude),longitude:Number(p.longitude),startedAt:started,endedAt:finished,updatedAt:change.changed_at,version:change.version});}
    if(kind==='catch')await db.runAsync(`INSERT INTO catches VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET species=excluded.species,weight=excluded.weight,length=excluded.length,bait=excluded.bait,equipment=excluded.equipment,latitude=excluded.latitude,longitude=excluded.longitude,occurred_at=excluded.occurred_at,updated_at=excluded.updated_at,version=excluded.version WHERE excluded.version>=catches.version`,change.entity_id,String(p.trip_id),String(p.species),p.weight_kg==null?null:Number(p.weight_kg),p.length_cm==null?null:Number(p.length_cm),String(p.bait),String(p.equipment),Number(p.latitude),Number(p.longitude),null,String(p.caught_at),change.changed_at,change.version);
    if(kind==='event'){const details=(p.details??{}) as Record<string,unknown>;const type=p.event_type as TripEvent['type'];const value=type==='bait_change'?String(details.bait??''):type==='note'?String(details.text??''):'';await db.runAsync(`INSERT INTO trip_events VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET type=excluded.type,value=excluded.value,latitude=excluded.latitude,longitude=excluded.longitude,occurred_at=excluded.occurred_at,version=excluded.version WHERE excluded.version>=trip_events.version`,change.entity_id,String(p.trip_id),type,value,Number(p.latitude??0),Number(p.longitude??0),String(p.occurred_at),change.version);}
    if(kind==='photo')await db.runAsync(`INSERT INTO photos VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET trip_id=excluded.trip_id,catch_id=excluded.catch_id,remote_key=excluded.remote_key,created_at=excluded.created_at,version=excluded.version WHERE excluded.version>=photos.version`,change.entity_id,String(p.trip_id),p.catch_id==null?null:String(p.catch_id),'','image/jpeg',null,change.entity_id,'uploaded',String(p.captured_at),change.version);
  }});}

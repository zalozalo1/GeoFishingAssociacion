import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const source = readFileSync(new URL('./database.ts', import.meta.url), 'utf8');

function templateLiteral(name: string): string {
  const match = source.match(new RegExp('const ' + name + ' = `([\\s\\S]*?)`;'));
  assert.ok(match?.[1], `${name} SQL was not found`);
  return match[1];
}

function v1Database(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(templateLiteral('migrationV1'));
  return db;
}

function insertTrip(db: DatabaseSync, id = 'trip-1', userId = 'user-1'): void {
  db.prepare(`INSERT INTO trips
    (id,user_id,spot_name,fishing_mode,participants,target_species,equipment,initial_bait,current_bait,
      water_temperature,notes,latitude,longitude,started_at,ended_at,status,updated_at,version)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,userId,'Lake','shore','','','Rod','Worm','Worm',
      12,'notes',41.7,44.8,'2026-08-01T08:00:00.000Z','2026-08-01T12:00:00.000Z','finished',
      '2026-08-01T12:00:00.000Z',3);
}

test('migration v2 preserves an existing journal and adds nullable weather columns', () => {
  const db = v1Database();
  insertTrip(db);
  db.exec(templateLiteral('migrationV2'));

  const columns = db.prepare('PRAGMA table_info(trips)').all() as { name: string }[];
  for (const name of ['air_pressure_hpa','weather_summary','weather_source','weather_observed_at']) {
    assert.ok(columns.some((column) => column.name === name), `${name} was not added`);
  }
  const row = db.prepare(`SELECT spot_name,version,air_pressure_hpa,weather_summary,
    weather_source,weather_observed_at FROM trips WHERE id=?`).get('trip-1');
  assert.deepEqual({ ...row }, { spot_name:'Lake',version:3,air_pressure_hpa:null,
    weather_summary:null,weather_source:null,weather_observed_at:null });
  assert.throws(() => db.prepare('UPDATE trips SET air_pressure_hpa=? WHERE id=?').run(1500,'trip-1'));
  db.close();
});

test('migration v3 preserves existing trip data and constrains optional catch reviews', () => {
  const db = v1Database();
  db.exec(templateLiteral('migrationV2'));
  insertTrip(db);
  db.exec(templateLiteral('migrationV3'));

  const columns = db.prepare('PRAGMA table_info(trips)').all() as { name: string }[];
  for (const name of ['catch_rating','catch_review']) {
    assert.ok(columns.some((column) => column.name === name), `${name} was not added`);
  }
  const preserved = db.prepare(`SELECT spot_name,notes,version,catch_rating,catch_review
    FROM trips WHERE id=?`).get('trip-1');
  assert.deepEqual({ ...preserved }, { spot_name:'Lake',notes:'notes',version:3,
    catch_rating:null,catch_review:null });

  db.prepare('UPDATE trips SET catch_rating=?,catch_review=? WHERE id=?').run(
    5,'A memorable day','trip-1');
  assert.throws(() => db.prepare('UPDATE trips SET catch_rating=? WHERE id=?').run(0,'trip-1'));
  assert.throws(() => db.prepare('UPDATE trips SET catch_rating=? WHERE id=?').run(2.5,'trip-1'));
  assert.throws(() => db.prepare('UPDATE trips SET catch_review=? WHERE id=?').run(
    'x'.repeat(2001),'trip-1'));
  db.close();
});

test('migration v4 closes legacy active trips without deleting journal data', () => {
  const db = v1Database();
  db.exec(templateLiteral('migrationV2'));
  db.exec(templateLiteral('migrationV3'));
  insertTrip(db);
  db.prepare("UPDATE trips SET ended_at=NULL,status='active' WHERE id=?").run('trip-1');

  db.exec(templateLiteral('migrationV4'));

  const row = db.prepare('SELECT spot_name,started_at,ended_at,status,version FROM trips WHERE id=?')
    .get('trip-1');
  assert.deepEqual({ ...row }, {
    spot_name: 'Lake', started_at: '2026-08-01T08:00:00.000Z',
    ended_at: '2026-08-01T08:00:00.000Z', status: 'finished', version: 3,
  });
  db.close();
});

test('migration v5 preserves trips and adds constrained weather metrics', () => {
  const db = v1Database();
  db.exec(templateLiteral('migrationV2'));
  db.exec(templateLiteral('migrationV3'));
  insertTrip(db);

  db.exec(templateLiteral('migrationV5'));

  const row = db.prepare('SELECT spot_name,air_temperature_c,wind_speed_kph FROM trips WHERE id=?')
    .get('trip-1');
  assert.deepEqual({ ...row }, { spot_name: 'Lake', air_temperature_c: null, wind_speed_kph: null });
  db.prepare('UPDATE trips SET air_temperature_c=?,wind_speed_kph=? WHERE id=?')
    .run(18.5, 12.3, 'trip-1');
  assert.throws(() => db.prepare('UPDATE trips SET air_temperature_c=? WHERE id=?').run(80, 'trip-1'));
  assert.throws(() => db.prepare('UPDATE trips SET wind_speed_kph=? WHERE id=?').run(-1, 'trip-1'));
  db.close();
});

test('migration v6 adds an optional weather description without changing existing weather', () => {
  const db = v1Database();
  db.exec(templateLiteral('migrationV2'));
  db.exec(templateLiteral('migrationV3'));
  db.exec(templateLiteral('migrationV5'));
  insertTrip(db);
  db.prepare('UPDATE trips SET weather_summary=? WHERE id=?').run('Sunny', 'trip-1');

  db.exec(templateLiteral('migrationV6'));

  const row = db.prepare('SELECT weather_summary,weather_description FROM trips WHERE id=?').get('trip-1');
  assert.deepEqual({ ...row }, { weather_summary: 'Sunny', weather_description: null });
  assert.throws(() => db.prepare('UPDATE trips SET weather_description=? WHERE id=?')
    .run('x'.repeat(1001), 'trip-1'));
  db.close();
});

test('trip sync serialization and remote mapping include catch review fields', () => {
  assert.match(source, /air_temperature_c: trip\.airTemperatureC/);
  assert.match(source, /wind_speed_kph: trip\.windSpeedKph/);
  assert.match(source, /weather_description: trip\.weatherDescription/);
  assert.match(source, /catch_rating: trip\.catchRating/);
  assert.match(source, /catch_review: trip\.catchReview/);
  assert.match(source, /catchRating:p\.catch_rating==null\?null:Number\(p\.catch_rating\)/);
  assert.match(source, /catchReview:p\.catch_review==null\?null:String\(p\.catch_review\)/);
});

test('editing a trip increments its version and queues the replacement payload', () => {
  const updateSource = source.slice(
    source.indexOf('export async function updateFinishedTrip'),
    source.indexOf('type TripRow'),
  );
  assert.match(updateSource, /version: existing\.version \+ 1/);
  assert.match(updateSource, /await upsertTrip\(db, updated\)/);
  assert.match(updateSource, /await enqueue\(db, userId, updated\.id, updated\.version, tripPayload\(updated\)\)/);
});

test('trip feed query counts all photos and selects the latest usable local cover', () => {
  const db = v1Database();
  db.exec(templateLiteral('migrationV2'));
  insertTrip(db);
  db.prepare(`INSERT INTO photos
    (id,trip_id,catch_id,local_uri,mime_type,byte_size,remote_key,upload_status,created_at,version)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run('photo-1','trip-1',null,'file:///cover.jpg','image/jpeg',10,null,
      'pending','2026-08-01T09:00:00.000Z',1);
  db.prepare(`INSERT INTO photos
    (id,trip_id,catch_id,local_uri,mime_type,byte_size,remote_key,upload_status,created_at,version)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run('photo-2','trip-1',null,'','image/jpeg',null,'photo-2',
      'uploaded','2026-08-01T10:00:00.000Z',1);

  const functionSource = source.slice(source.indexOf('export async function listTripFeedItems'));
  const query = functionSource.match(/getAllAsync<TripRow>\(`([\s\S]*?)`, userId\)/)?.[1];
  assert.ok(query, 'feed query was not found');
  const row = db.prepare(query).get('user-1') as Record<string, unknown>;
  assert.equal(row.cover_photo_uri, 'file:///cover.jpg');
  assert.equal(row.photo_count, 2);
  db.close();
});

test('deleting a local trip cascades through catches, events, and photos', () => {
  const db = v1Database();
  db.exec(templateLiteral('migrationV2'));
  insertTrip(db);
  db.prepare(`INSERT INTO catches VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'catch-1','trip-1','Trout',1,20,'Worm','Rod',41.7,44.8,null,
    '2026-08-01T09:00:00.000Z','2026-08-01T09:00:00.000Z',1);
  db.prepare(`INSERT INTO trip_events VALUES (?,?,?,?,?,?,?,?)`).run(
    'event-1','trip-1','bite','',41.7,44.8,'2026-08-01T09:05:00.000Z',1);
  db.prepare(`INSERT INTO photos VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    'photo-1','trip-1','catch-1','file:///catch.jpg','image/jpeg',10,null,'pending',
    '2026-08-01T09:10:00.000Z',1);

  db.prepare('DELETE FROM trips WHERE id=? AND user_id=?').run('trip-1','user-1');
  for (const table of ['trips','catches','trip_events','photos']) {
    const row = db.prepare(`SELECT COUNT(*) value FROM ${table}`).get() as { value: number };
    assert.equal(row.value, 0, `${table} retained a deleted trip record`);
  }
  db.close();
});

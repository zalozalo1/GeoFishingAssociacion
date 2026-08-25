-- Canonical, association-owned fishing spots. Trips keep their existing name and
-- coordinates as immutable historical snapshots; `spot_id` is only their current shared
-- identity. 0015 is intentionally retained as an upgrade bridge for installations that
-- already shipped the earlier `spots` table.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE IF NOT EXISTS fishing_spots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
    latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    merged_into_id TEXT REFERENCES fishing_spots(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (merged_into_id IS NULL OR merged_into_id <> id)
);

-- Preserve canonical metadata and ids from the compatibility model first. This also
-- reconstructs the parent rows for any pre-existing trip links before the foreign key is
-- redirected to `fishing_spots`.
INSERT OR IGNORE INTO fishing_spots(
    id,name,latitude,longitude,version,created_by_user_id,merged_into_id,created_at,updated_at
)
SELECT id,trim(name),latitude,longitude,1,created_by,NULL,created_at,updated_at
FROM spots;

-- Backfill live trips conservatively: only a normalized name plus coordinates matching at
-- five decimal places share an identity. An existing compatibility id wins, preserving a
-- stable public link; otherwise the lowest trip id is the deterministic canonical id.
INSERT OR IGNORE INTO fishing_spots(
    id,name,latitude,longitude,version,created_by_user_id,merged_into_id,created_at,updated_at
)
SELECT
    MIN(COALESCE(spot_id,id)),MIN(trim(spot_name)),AVG(latitude),AVG(longitude),1,NULL,NULL,
    MIN(started_at),MAX(updated_at)
FROM trips
WHERE deleted_at IS NULL
GROUP BY lower(trim(spot_name)),round(latitude,5),round(longitude,5);

-- SQLite still executes ON DELETE actions while constraint checks are deferred. Preserve
-- the three live child tables in constraint-free staging tables before replacing their
-- parent, then restore them once the new parent rows exist.
CREATE TABLE migration_0016_photos AS
SELECT id,user_id,trip_id,storage_key,content_type,byte_size,captured_at,version,deleted_at,
       updated_at
FROM photos;

CREATE TABLE migration_0016_trip_reactions AS
SELECT trip_id,user_id,reaction,created_at,updated_at
FROM trip_reactions;

CREATE TABLE migration_0016_trip_comments AS
SELECT id,trip_id,user_id,parent_id,body,created_at,updated_at
FROM trip_comments;

-- Remove the child tables before their parent so ON DELETE actions have nothing left to
-- erase. They are recreated with the same constraints and indexes after the parent swap.
DROP TABLE trip_comments;
DROP TABLE trip_reactions;
DROP TABLE photos;

CREATE TABLE trips_rebuilt_0016 (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    spot_id TEXT REFERENCES fishing_spots(id) ON DELETE SET NULL,
    spot_name TEXT NOT NULL,
    fishing_mode TEXT NOT NULL CHECK (fishing_mode IN ('shore', 'boat')),
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    participants_json TEXT NOT NULL DEFAULT '[]',
    target_species_json TEXT NOT NULL DEFAULT '[]',
    equipment TEXT NOT NULL,
    initial_bait TEXT NOT NULL,
    current_bait TEXT NOT NULL,
    water_temperature REAL,
    notes TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    version INTEGER NOT NULL CHECK (version > 0),
    deleted_at TEXT,
    updated_at TEXT NOT NULL,
    air_pressure_hpa REAL
        CHECK (air_pressure_hpa IS NULL OR air_pressure_hpa BETWEEN 800 AND 1100),
    weather_summary TEXT,
    weather_source TEXT,
    weather_observed_at TEXT,
    catch_rating INTEGER
        CHECK (
            catch_rating IS NULL
            OR (typeof(catch_rating) = 'integer' AND catch_rating BETWEEN 1 AND 5)
        ),
    catch_review TEXT
        CHECK (catch_review IS NULL OR length(catch_review) <= 2000),
    air_temperature_c REAL
        CHECK (air_temperature_c IS NULL OR air_temperature_c BETWEEN -100 AND 70),
    wind_speed_kph REAL
        CHECK (wind_speed_kph IS NULL OR wind_speed_kph BETWEEN 0 AND 500),
    weather_description TEXT
        CHECK (weather_description IS NULL OR length(weather_description) <= 1000),
    baits_json TEXT NOT NULL DEFAULT '[]',
    participant_members_json TEXT NOT NULL DEFAULT '[]'
);

INSERT INTO trips_rebuilt_0016(
    id,user_id,spot_id,spot_name,fishing_mode,latitude,longitude,participants_json,
    target_species_json,equipment,initial_bait,current_bait,water_temperature,notes,
    started_at,finished_at,version,deleted_at,updated_at,air_pressure_hpa,weather_summary,
    weather_source,weather_observed_at,catch_rating,catch_review,air_temperature_c,
    wind_speed_kph,weather_description,baits_json,participant_members_json
)
SELECT
    legacy.id,legacy.user_id,
    CASE
        WHEN legacy.deleted_at IS NOT NULL THEN legacy.spot_id
        ELSE (
            SELECT MIN(COALESCE(candidate.spot_id,candidate.id))
            FROM trips candidate
            WHERE candidate.deleted_at IS NULL
              AND lower(trim(candidate.spot_name))=lower(trim(legacy.spot_name))
              AND round(candidate.latitude,5)=round(legacy.latitude,5)
              AND round(candidate.longitude,5)=round(legacy.longitude,5)
        )
    END,
    legacy.spot_name,legacy.fishing_mode,legacy.latitude,legacy.longitude,
    legacy.participants_json,legacy.target_species_json,legacy.equipment,legacy.initial_bait,
    legacy.current_bait,legacy.water_temperature,legacy.notes,legacy.started_at,
    legacy.finished_at,legacy.version,legacy.deleted_at,legacy.updated_at,
    legacy.air_pressure_hpa,legacy.weather_summary,legacy.weather_source,
    legacy.weather_observed_at,legacy.catch_rating,legacy.catch_review,
    legacy.air_temperature_c,legacy.wind_speed_kph,legacy.weather_description,
    legacy.baits_json,legacy.participant_members_json
FROM trips legacy;

DROP TABLE trips;
ALTER TABLE trips_rebuilt_0016 RENAME TO trips;

CREATE TABLE photos (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    storage_key TEXT,
    content_type TEXT,
    byte_size INTEGER,
    captured_at TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    deleted_at TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE trip_reactions (
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reaction TEXT NOT NULL CHECK (reaction IN ('like', 'fish', 'fire', 'wow')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (trip_id,user_id)
);

CREATE TABLE trip_comments (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES trip_comments(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT INTO photos(
    id,user_id,trip_id,storage_key,content_type,byte_size,captured_at,version,deleted_at,updated_at
)
SELECT id,user_id,trip_id,storage_key,content_type,byte_size,captured_at,version,deleted_at,
       updated_at
FROM migration_0016_photos;

INSERT INTO trip_reactions(trip_id,user_id,reaction,created_at,updated_at)
SELECT trip_id,user_id,reaction,created_at,updated_at
FROM migration_0016_trip_reactions;

INSERT INTO trip_comments(id,trip_id,user_id,parent_id,body,created_at,updated_at)
SELECT id,trip_id,user_id,parent_id,body,created_at,updated_at
FROM migration_0016_trip_comments;

DROP TABLE migration_0016_photos;
DROP TABLE migration_0016_trip_reactions;
DROP TABLE migration_0016_trip_comments;
DROP TABLE spots;

-- Recreate every index owned by the four replaced tables, then add the canonical history
-- index. The coordinate index starts with latitude because nearby and viewport reads use
-- it as their first range predicate.
CREATE INDEX idx_trips_user_updated ON trips(user_id,updated_at);

CREATE INDEX idx_trips_user_started_live
    ON trips(user_id,started_at DESC,id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_trips_started_live
    ON trips(started_at DESC,id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX idx_photos_user_updated ON photos(user_id,updated_at);

CREATE INDEX idx_photos_trip_captured_ready
    ON photos(trip_id,captured_at DESC,id DESC)
    WHERE deleted_at IS NULL AND storage_key IS NOT NULL
        AND content_type IS NOT NULL AND byte_size IS NOT NULL;

CREATE INDEX idx_photos_trip_cover
    ON photos(trip_id,(substr(content_type,1,6)='video/'),captured_at DESC,id DESC)
    WHERE deleted_at IS NULL AND storage_key IS NOT NULL
        AND content_type IS NOT NULL AND byte_size IS NOT NULL;

CREATE INDEX idx_trip_reactions_user ON trip_reactions(user_id);

CREATE INDEX idx_trip_comments_roots
    ON trip_comments(trip_id,created_at DESC,id DESC)
    WHERE parent_id IS NULL;

CREATE INDEX idx_trip_comments_replies
    ON trip_comments(parent_id,created_at,id)
    WHERE parent_id IS NOT NULL;

CREATE INDEX idx_trip_comments_trip ON trip_comments(trip_id,user_id);

CREATE INDEX idx_fishing_spots_active_coordinates
    ON fishing_spots(latitude,longitude,id)
    WHERE merged_into_id IS NULL;

CREATE INDEX idx_fishing_spots_merged_into
    ON fishing_spots(merged_into_id)
    WHERE merged_into_id IS NOT NULL;

CREATE INDEX idx_trips_spot_started_live
    ON trips(spot_id,started_at DESC,id DESC)
    WHERE deleted_at IS NULL AND spot_id IS NOT NULL;

PRAGMA defer_foreign_keys = OFF;

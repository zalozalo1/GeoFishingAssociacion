PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'active', 'suspended', 'rejected')),
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_status_created ON users(status, created_at DESC);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    jti TEXT PRIMARY KEY,
    family_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    replaced_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_family ON refresh_tokens(family_id);

CREATE TABLE IF NOT EXISTS trips (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trips_user_updated ON trips(user_id, updated_at);

CREATE TABLE IF NOT EXISTS trip_events (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (event_type IN ('bite', 'bait_change', 'note')),
    latitude REAL,
    longitude REAL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    occurred_at TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    deleted_at TEXT,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_trip_occurred ON trip_events(trip_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_user_updated ON trip_events(user_id, updated_at);

CREATE TABLE IF NOT EXISTS catches (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    species TEXT NOT NULL,
    weight_kg REAL,
    length_cm REAL,
    bait TEXT NOT NULL,
    equipment TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    caught_at TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    deleted_at TEXT,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_catches_trip_caught ON catches(trip_id, caught_at);
CREATE INDEX IF NOT EXISTS idx_catches_user_updated ON catches(user_id, updated_at);

CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    catch_id TEXT REFERENCES catches(id) ON DELETE SET NULL,
    storage_key TEXT,
    content_type TEXT,
    byte_size INTEGER,
    captured_at TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    deleted_at TEXT,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_photos_user_updated ON photos(user_id, updated_at);

CREATE TABLE IF NOT EXISTS sync_operations (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    operation_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('trip', 'event', 'catch', 'photo')),
    entity_id TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    PRIMARY KEY (user_id, operation_id)
);

CREATE TABLE IF NOT EXISTS sync_changes (
    change_id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('trip', 'event', 'catch', 'photo')),
    entity_id TEXT NOT NULL,
    changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_changes_user_cursor ON sync_changes(user_id, change_id);

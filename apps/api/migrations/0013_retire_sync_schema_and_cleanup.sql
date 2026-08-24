-- Housekeeping the schema has been missing: an index the feed reads on every row, an index
-- the token sweep needs, a ledger for storage objects whose deletion failed, and the
-- removal of four tables left behind by the retired live-session sync design.

-- Counting a trip's comments has no usable index today. The two existing indexes are
-- partial -- one covers roots, the other replies -- so neither can answer "how many
-- comments does this trip have", and the count in TRIP_SELECT degrades to a full scan of
-- `trip_comments` for every row of every feed page. `user_id` rides along so the join to
-- `users` that filters suspended authors is served from the index too.
CREATE INDEX IF NOT EXISTS idx_trip_comments_trip
    ON trip_comments(trip_id, user_id);

-- Rotation has only ever soft-revoked, so this table grew by a row per login and per
-- refresh, for every member, forever. The sweep deletes by expiry; without this index it
-- would scan the very table it exists to keep small.
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires
    ON refresh_tokens(expires_at);

-- Objects that outlived the row pointing at them.
--
-- Deleting stored bytes is best effort by design: the database write is authoritative, and
-- a row pointing at deleted content costs every reader a broken image, while an orphaned
-- object costs only storage. What was missing is the second half -- a failed delete was
-- logged and then forgotten, so a momentary R2 outage billed for those bytes forever.
-- Writing the key down here turns "best effort" into "retried until it succeeds".
--
-- `attempts` leads the retry order so a key that cannot be deleted sinks below the ones
-- that can, instead of blocking them.
CREATE TABLE IF NOT EXISTS orphaned_objects (
    storage_key TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    first_seen_at TEXT NOT NULL,
    last_attempt_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_orphaned_objects_retry
    ON orphaned_objects(attempts, first_seen_at);

-- `photos.catch_id` is the last reference to the `catches` table. Nothing has written it
-- since live sessions were removed, so every row is already NULL, but dropping `catches`
-- while the column still declares a foreign key to it would leave the constraint dangling:
-- a later write of a non-NULL id would fail against a table that no longer exists. The
-- column is removed by rebuilding the table, which is also the only way SQLite drops a
-- column that participates in a foreign key.
CREATE TABLE photos_rebuilt (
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

INSERT INTO photos_rebuilt(
    id, user_id, trip_id, storage_key, content_type, byte_size, captured_at, version,
    deleted_at, updated_at
)
SELECT id, user_id, trip_id, storage_key, content_type, byte_size, captured_at, version,
       deleted_at, updated_at
FROM photos;

DROP TABLE photos;

ALTER TABLE photos_rebuilt RENAME TO photos;

-- Both indexes belonged to the table that was just replaced, so they are recreated exactly
-- as migrations 0001 and 0006 defined them.
CREATE INDEX IF NOT EXISTS idx_photos_user_updated ON photos(user_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_photos_trip_captured_ready
    ON photos(trip_id, captured_at DESC, id DESC)
    WHERE deleted_at IS NULL AND storage_key IS NOT NULL
        AND content_type IS NOT NULL AND byte_size IS NOT NULL;

-- The live-session tables. A trip is written whole now: `trip_events` recorded bites and
-- bait changes as they happened, `catches` was the per-fish log, and the two `sync_*`
-- tables carried the device-replay contract that `/api/v1/sync` served. Nothing in the
-- codebase has read or written any of them since that design was removed, yet every fresh
-- database still created them and every index on them still cost writes. Dropping a table
-- takes its indexes with it, so they need no separate statements.
DROP TABLE IF EXISTS trip_events;
DROP TABLE IF EXISTS catches;
DROP TABLE IF EXISTS sync_operations;
DROP TABLE IF EXISTS sync_changes;

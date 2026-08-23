-- The journal becomes readable by every active member. Reads are no longer scoped to one
-- owner, so the feed's ordering predicate loses its `user_id` prefix: without this index a
-- global cursor page would scan the whole live trip set instead of seeking into it.
CREATE INDEX IF NOT EXISTS idx_trips_started_live
    ON trips(started_at DESC, id DESC)
    WHERE deleted_at IS NULL;

-- One active reaction per member per trip. The primary key is the whole identity of the
-- row, so reacting again replaces the previous choice instead of accumulating rows, and a
-- retried request is naturally idempotent. The allowed set is a CHECK rather than
-- application-only validation so a new reaction type requires a reviewed migration.
CREATE TABLE IF NOT EXISTS trip_reactions (
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reaction TEXT NOT NULL CHECK (reaction IN ('like', 'fish', 'fire', 'wow')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (trip_id, user_id)
);

-- Deleting an account withdraws its reactions; the `trip_id` half of the primary key
-- already covers per-trip counting, so only the account direction needs its own index.
CREATE INDEX IF NOT EXISTS idx_trip_reactions_user ON trip_reactions(user_id);

-- Comments carry no `version` and no `deleted_at`. They cannot be edited, so there is no
-- lost-update window for an optimistic-concurrency version to protect, and a delete is a
-- real delete: `ON DELETE CASCADE` on `parent_id` means removing a comment removes the
-- replies written underneath it. The other journal tables carry `deleted_at` for the
-- superseded sync contract, and copying that here would add a permanently NULL column.
CREATE TABLE IF NOT EXISTS trip_comments (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES trip_comments(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Threads are exactly one level deep, which the repository enforces on insert. These two
-- partial indexes match that shape: roots page newest-first per trip, replies read
-- oldest-first under one parent so a thread reads in the order it was written.
CREATE INDEX IF NOT EXISTS idx_trip_comments_roots
    ON trip_comments(trip_id, created_at DESC, id DESC)
    WHERE parent_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_trip_comments_replies
    ON trip_comments(parent_id, created_at, id)
    WHERE parent_id IS NOT NULL;

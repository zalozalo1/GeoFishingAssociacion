-- Three things the read paths and the auth paths were missing: an index the feed's cover
-- lookup can actually use, an index for the administrator's default user list, and the
-- counters that bound how often an unauthenticated endpoint may be called.

-- The cover lookup runs once per trip on every feed page, and no index could serve it.
-- `idx_photos_trip_captured_ready` orders by `(trip_id, captured_at DESC, id DESC)`, but
-- the query sorts by "still before clip" first, so SQLite had to sort regardless -- and
-- having to sort anyway, it preferred `idx_photos_user_updated` and read every photo the
-- member had ever uploaded, across all of their trips, to pick one row.
--
-- The ordering term is spelled `substr(content_type,1,6)='video/'` rather than
-- `content_type LIKE 'video/%'` because LIKE's behaviour depends on a connection pragma and
-- so cannot appear in an index. Uploads lowercase the content type before storing it, so
-- the two agree on every row this application writes.
CREATE INDEX IF NOT EXISTS idx_photos_trip_cover
    ON photos(trip_id, (substr(content_type, 1, 6) = 'video/'), captured_at DESC, id DESC)
    WHERE deleted_at IS NULL AND storage_key IS NOT NULL
        AND content_type IS NOT NULL AND byte_size IS NOT NULL;

-- The administrator's user list opens unfiltered and orders by signup date, which
-- `idx_users_status_created` cannot serve without a status to seek on: the default view of
-- the dashboard was a full scan plus a sort.
CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at DESC);

-- Fixed-window request counters.
--
-- Nothing in this API limited how often an unauthenticated endpoint could be called, and
-- login is the most expensive request it serves: Argon2id at 19 MiB is deliberately slow,
-- which makes an unthrottled login flood both a password-guessing channel and a direct
-- attack on the CPU budget of the very Durable Object that exists to afford that hash.
--
-- The counter lives in the database rather than in memory because there is no single
-- process to hold it: Workers spreads requests across isolates, and the Docker deployment
-- is a separate runtime again. One row per bucket per window, replaced in place when the
-- window rolls over, so the table's size is bounded by the number of distinct callers in
-- one window rather than by traffic.
CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    hits INTEGER NOT NULL DEFAULT 0 CHECK (hits >= 0)
);

-- Rolled-over rows are swept on the same schedule as expired tokens.
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);

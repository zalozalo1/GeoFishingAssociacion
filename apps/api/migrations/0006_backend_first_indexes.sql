CREATE INDEX IF NOT EXISTS idx_trips_user_started_live
    ON trips(user_id, started_at DESC, id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_catches_trip_caught_live
    ON catches(trip_id, caught_at DESC, id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_events_trip_occurred_live
    ON trip_events(trip_id, occurred_at DESC, id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_photos_trip_captured_ready
    ON photos(trip_id, captured_at DESC, id DESC)
    WHERE deleted_at IS NULL AND storage_key IS NOT NULL
        AND content_type IS NOT NULL AND byte_size IS NOT NULL;

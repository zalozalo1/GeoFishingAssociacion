-- Compatibility migration retained because databases created by earlier builds already
-- recorded this filename. The canonical model in 0016 migrates these rows and replaces
-- the trip foreign key without rewriting any trip snapshot fields.
CREATE TABLE IF NOT EXISTS spots (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

ALTER TABLE trips
    ADD COLUMN spot_id TEXT REFERENCES spots(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_spots_coordinates
    ON spots(latitude, longitude, id);

CREATE INDEX IF NOT EXISTS idx_trips_spot_started
    ON trips(spot_id, started_at DESC, id DESC)
    WHERE deleted_at IS NULL;

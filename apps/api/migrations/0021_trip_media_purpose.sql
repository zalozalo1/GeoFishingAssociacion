-- Keep the optional bait/setup reference photo separate from the trip story gallery.
-- Existing media is gallery media; only clients that explicitly label a new upload opt
-- into the setup slot.
ALTER TABLE photos
ADD COLUMN purpose TEXT NOT NULL DEFAULT 'gallery'
    CHECK (purpose IN ('gallery','setup'));

-- Feed covers must come from the story gallery. A setup reference image is intentionally
-- small on the detail page and should never become the large journal-card photograph.
DROP INDEX IF EXISTS idx_photos_trip_cover;
CREATE INDEX idx_photos_trip_cover
    ON photos(trip_id,(substr(content_type,1,6)='video/'),captured_at DESC,id DESC)
    WHERE purpose='gallery' AND deleted_at IS NULL AND storage_key IS NOT NULL
        AND content_type IS NOT NULL AND byte_size IS NOT NULL;

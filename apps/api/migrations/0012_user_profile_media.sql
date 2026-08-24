-- A member's identity beyond a name: a short bio, a profile picture and a cover image.
--
-- The two images live on `users` rather than in a table of their own because every query
-- that already renders an author -- the shared feed, the map points, comment threads,
-- the member picker -- joins `users` for the display name. A separate table would add a
-- LEFT JOIN to each of those read paths to draw one small circle; two column groups here
-- cost nothing extra to read and keep a replacement a single-statement write.
--
-- Unlike a trip photo, a profile image is mutable: uploading a new one overwrites the
-- pointer and orphans the previous R2 object, which the endpoint deletes best-effort.
-- `*_updated_at` is therefore what busts the client's image cache, exactly as a trip's
-- `updated_at` does for its photos; the id alone would keep serving the old bytes.
ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';

ALTER TABLE users ADD COLUMN avatar_media_id TEXT;
ALTER TABLE users ADD COLUMN avatar_storage_key TEXT;
ALTER TABLE users ADD COLUMN avatar_content_type TEXT;
ALTER TABLE users ADD COLUMN avatar_updated_at TEXT;

ALTER TABLE users ADD COLUMN cover_media_id TEXT;
ALTER TABLE users ADD COLUMN cover_storage_key TEXT;
ALTER TABLE users ADD COLUMN cover_content_type TEXT;
ALTER TABLE users ADD COLUMN cover_updated_at TEXT;

-- Profile images are served through the same `/photos/{id}/content` route as trip media, so
-- the download resolves an id that belongs to no trip against these two columns. The unique
-- partial indexes make that lookup a seek and stop one media id from naming two members.
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_avatar_media
    ON users(avatar_media_id) WHERE avatar_media_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_cover_media
    ON users(cover_media_id) WHERE cover_media_id IS NOT NULL;

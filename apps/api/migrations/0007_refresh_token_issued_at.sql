ALTER TABLE refresh_tokens ADD COLUMN issued_at INTEGER;

-- created_at is the best available whole-second issuance time for legacy rows.
-- A reconstructed legacy token is accepted only if its SHA-256 fingerprint matches exactly.
UPDATE refresh_tokens
SET issued_at = CAST(strftime('%s', created_at) AS INTEGER)
WHERE issued_at IS NULL;

-- Email ownership is proved with a short numeric code before an administrator ever
-- sees the registration. Accounts that existed before this migration were created
-- when no verification step existed, so they are backfilled as verified rather than
-- being locked out of a login path that now requires proof.
ALTER TABLE users ADD COLUMN email_verified_at TEXT;

UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;

-- One live challenge per account: a resend replaces the previous code instead of
-- accumulating rows, so an expired or consumed code can never be replayed.
CREATE TABLE IF NOT EXISTS email_verifications (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_verifications_expires ON email_verifications(expires_at);

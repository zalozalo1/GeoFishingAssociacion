-- A registration is not an account. Until the address is proved, the submitted details
-- live here and never in `users`, so an abandoned attempt cannot occupy an email address
-- and a second attempt with the same address simply replaces the first.
CREATE TABLE IF NOT EXISTS pending_registrations (
    email TEXT PRIMARY KEY COLLATE NOCASE,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    password_hash TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_registrations_expires
    ON pending_registrations(expires_at);

-- Accounts the previous flow created before their address was proved are moved back into
-- the waiting room rather than deleted: name, email, and password hash all survive. Their
-- old code cannot come with them because the fingerprint is now keyed by email instead of
-- user id, so the challenge is stored already expired and '' as a code hash, which no
-- SHA-256 HMAC can equal. Requesting a new code replaces the row and completes signup.
INSERT OR IGNORE INTO pending_registrations(
    email, name, password_hash, code_hash, attempts, expires_at, sent_at, created_at
)
SELECT email, name, password_hash, '', 0, created_at, created_at, created_at
FROM users
WHERE email_verified_at IS NULL;

-- Safe to cascade: an unverified account could never log in, so it owns no journal data.
DELETE FROM users WHERE email_verified_at IS NULL;

-- Verification is now only ever part of registration, so the standalone challenge table
-- has no remaining purpose.
DROP TABLE IF EXISTS email_verifications;

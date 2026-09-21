PRAGMA foreign_keys = ON;

-- One live reset challenge per account. The code itself is never stored: code_hash is a
-- keyed fingerprint bound to the account's current password hash, so changing the
-- password immediately invalidates every previously issued challenge.
CREATE TABLE password_resets (
    email TEXT PRIMARY KEY COLLATE NOCASE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    expires_at TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_password_resets_expires ON password_resets(expires_at);

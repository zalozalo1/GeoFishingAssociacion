-- Chat attachment bytes live in private object storage. D1/SQLite stores only bounded
-- metadata and the state machine that decides whether those bytes may be shown.
--
-- `chat_messages` originally required text for every live message. Rebuild the table (and
-- its two foreign-key children) so a message may instead contain one to four attachments.
-- The child tables are copied before their old versions are dropped, avoiding cascades while
-- foreign keys remain enabled in both the local and D1 migration runners.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE chat_messages_with_attachments (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    message_seq INTEGER NOT NULL CHECK (message_seq >= 1),
    author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    body TEXT CHECK (body IS NULL OR length(body) BETWEEN 1 AND 4000),
    attachment_count INTEGER NOT NULL DEFAULT 0 CHECK (attachment_count BETWEEN 0 AND 4),
    reply_to_message_id TEXT REFERENCES chat_messages_with_attachments(id) ON DELETE SET NULL,
    reply_snapshot_json TEXT,
    create_payload_hash TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    deletion_kind TEXT CHECK (deletion_kind IS NULL OR deletion_kind IN ('unsent','moderated')),
    UNIQUE (chat_id,message_seq),
    CHECK (
        (deleted_at IS NULL AND deletion_kind IS NULL
            AND (body IS NOT NULL OR attachment_count BETWEEN 1 AND 4))
        OR
        (deleted_at IS NOT NULL AND body IS NULL AND attachment_count=0
            AND deletion_kind IS NOT NULL)
    )
);

INSERT INTO chat_messages_with_attachments(
    id,chat_id,message_seq,author_user_id,body,attachment_count,reply_to_message_id,
    reply_snapshot_json,create_payload_hash,version,created_at,updated_at,deleted_at,
    deleted_by_user_id,deletion_kind
)
SELECT id,chat_id,message_seq,author_user_id,body,0,reply_to_message_id,
       reply_snapshot_json,create_payload_hash,version,created_at,updated_at,deleted_at,
       deleted_by_user_id,deletion_kind
FROM chat_messages;

CREATE TABLE chat_message_reactions_with_attachments (
    message_id TEXT NOT NULL REFERENCES chat_messages_with_attachments(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reaction TEXT NOT NULL CHECK (reaction IN ('like','love','laugh','wow','sad','angry')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (message_id,user_id)
);

INSERT INTO chat_message_reactions_with_attachments(
    message_id,user_id,reaction,created_at,updated_at
)
SELECT message_id,user_id,reaction,created_at,updated_at
FROM chat_message_reactions;

CREATE TABLE chat_reports_with_attachments (
    id TEXT PRIMARY KEY,
    reporter_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    chat_id TEXT REFERENCES chats(id) ON DELETE SET NULL,
    message_id TEXT REFERENCES chat_messages_with_attachments(id) ON DELETE SET NULL,
    reported_author_user_id TEXT,
    category TEXT NOT NULL CHECK (category IN (
        'spam','harassment','hate_speech','threats','sexual_content','other'
    )),
    details TEXT CHECK (details IS NULL OR length(details) <= 2000),
    evidence_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','dismissed','redacted','suspended')),
    reviewed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TEXT,
    action TEXT CHECK (action IS NULL OR action IN ('dismiss','redact','suspend')),
    action_note TEXT CHECK (action_note IS NULL OR length(action_note) <= 2000),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT INTO chat_reports_with_attachments(
    id,reporter_user_id,chat_id,message_id,reported_author_user_id,category,details,
    evidence_json,status,reviewed_by_user_id,reviewed_at,action,action_note,created_at,updated_at
)
SELECT id,reporter_user_id,chat_id,message_id,reported_author_user_id,category,details,
       evidence_json,status,reviewed_by_user_id,reviewed_at,action,action_note,created_at,updated_at
FROM chat_reports;

DROP TABLE chat_message_reactions;
DROP TABLE chat_reports;
DROP TABLE chat_messages;

ALTER TABLE chat_messages_with_attachments RENAME TO chat_messages;
ALTER TABLE chat_message_reactions_with_attachments RENAME TO chat_message_reactions;
ALTER TABLE chat_reports_with_attachments RENAME TO chat_reports;

CREATE INDEX idx_chat_messages_page ON chat_messages(chat_id,message_seq DESC);
CREATE INDEX idx_chat_messages_author ON chat_messages(author_user_id,created_at DESC);
CREATE INDEX idx_chat_message_reactions_user
    ON chat_message_reactions(user_id,message_id);
CREATE INDEX idx_chat_reports_queue ON chat_reports(status,created_at DESC,id DESC);
CREATE INDEX idx_chat_reports_message ON chat_reports(message_id,created_at DESC);
CREATE UNIQUE INDEX idx_chat_reports_reporter_message
    ON chat_reports(reporter_user_id,message_id)
    WHERE reporter_user_id IS NOT NULL AND message_id IS NOT NULL;

CREATE TABLE chat_attachments (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE RESTRICT,
    uploader_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    draft_message_id TEXT NOT NULL,
    message_id TEXT REFERENCES chat_messages(id) ON DELETE RESTRICT,
    position INTEGER CHECK (position IS NULL OR position BETWEEN 0 AND 3),
    kind TEXT NOT NULL CHECK (kind IN ('image','video','voice','file')),
    file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
    content_type TEXT NOT NULL CHECK (length(content_type) BETWEEN 1 AND 100),
    -- The default video ceiling is 25 MiB, but Settings deliberately permits an
    -- operator-configured ceiling up to 50 MiB. Keep persistence able to represent every
    -- value the validated application configuration can admit.
    byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 52428800),
    sha256_hex TEXT NOT NULL CHECK (length(sha256_hex)=64),
    storage_key TEXT NOT NULL UNIQUE,
    width INTEGER CHECK (width IS NULL OR width BETWEEN 1 AND 20000),
    height INTEGER CHECK (height IS NULL OR height BETWEEN 1 AND 20000),
    duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms BETWEEN 1 AND 300000),
    create_payload_hash TEXT NOT NULL CHECK (length(create_payload_hash)=64),
    status TEXT NOT NULL CHECK (status IN ('ready','attached','retained')),
    expires_at TEXT NOT NULL,
    attached_at TEXT,
    retain_until TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (message_id,position),
    CHECK (
        (status='ready' AND message_id IS NULL AND position IS NULL
            AND attached_at IS NULL AND retain_until IS NULL)
        OR
        (status='attached' AND message_id IS NOT NULL AND position IS NOT NULL
            AND attached_at IS NOT NULL AND retain_until IS NULL)
        OR
        (status='retained' AND message_id IS NOT NULL AND position IS NULL
            AND attached_at IS NOT NULL AND retain_until IS NOT NULL)
    )
);

CREATE INDEX idx_chat_attachments_message
    ON chat_attachments(message_id,position) WHERE status='attached';
CREATE INDEX idx_chat_attachments_retention
    ON chat_attachments(status,expires_at,retain_until,id);
CREATE INDEX idx_chat_attachments_uploader
    ON chat_attachments(uploader_user_id,status,created_at DESC);
CREATE INDEX idx_chat_attachments_chat ON chat_attachments(chat_id,id);

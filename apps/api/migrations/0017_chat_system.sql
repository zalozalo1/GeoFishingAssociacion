-- Canonical chat history lives in D1/SQLite. Durable Objects coordinate live signals only;
-- they never become a second message store.
PRAGMA foreign_keys = ON;

CREATE TABLE chats (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('direct','group','community')),
    title TEXT CHECK (title IS NULL OR length(trim(title)) BETWEEN 1 AND 100),
    direct_key TEXT UNIQUE,
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    next_message_seq INTEGER NOT NULL DEFAULT 1 CHECK (next_message_seq >= 1),
    next_event_seq INTEGER NOT NULL DEFAULT 1 CHECK (next_event_seq >= 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (
        (kind='direct' AND title IS NULL AND direct_key IS NOT NULL)
        OR (kind='group' AND title IS NOT NULL AND direct_key IS NULL)
        OR (kind='community' AND title IS NOT NULL AND direct_key IS NULL)
    )
);

-- This UUID is part of the public API contract. INSERT OR IGNORE makes the migration safe
-- for installations that seeded the room while rolling out an earlier build.
INSERT OR IGNORE INTO chats(
    id,kind,title,direct_key,created_by_user_id,next_message_seq,next_event_seq,created_at,updated_at
) VALUES(
    '00000000-0000-4000-8000-0000000000c1','community','GeoFishing Community',NULL,NULL,
    1,1,'2026-08-26T00:00:00.000Z','2026-08-26T00:00:00.000Z'
);

CREATE TABLE chat_members (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin','owner')),
    joined_at TEXT NOT NULL,
    left_at TEXT,
    PRIMARY KEY (chat_id,user_id)
);
CREATE INDEX idx_chat_members_user_active
    ON chat_members(user_id,chat_id) WHERE left_at IS NULL;
CREATE UNIQUE INDEX idx_chat_members_one_owner
    ON chat_members(chat_id) WHERE role='owner' AND left_at IS NULL;

CREATE TRIGGER chat_group_member_limit_insert
BEFORE INSERT ON chat_members
WHEN NEW.left_at IS NULL
 AND (SELECT kind FROM chats WHERE id=NEW.chat_id)='group'
 AND (SELECT COUNT(*) FROM chat_members WHERE chat_id=NEW.chat_id AND left_at IS NULL)>=50
BEGIN
    SELECT RAISE(ABORT,'chat group member limit');
END;

CREATE TRIGGER chat_group_member_limit_rejoin
BEFORE UPDATE OF left_at ON chat_members
WHEN OLD.left_at IS NOT NULL AND NEW.left_at IS NULL
 AND (SELECT kind FROM chats WHERE id=NEW.chat_id)='group'
 AND (SELECT COUNT(*) FROM chat_members WHERE chat_id=NEW.chat_id AND left_at IS NULL)>=50
BEGIN
    SELECT RAISE(ABORT,'chat group member limit');
END;

-- Per-user state is separate from membership so the virtual community room does not need
-- one membership row per account.
CREATE TABLE chat_user_state (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_message_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_read_message_seq >= 0),
    muted_until TEXT,
    notifications_enabled INTEGER NOT NULL DEFAULT 1 CHECK (notifications_enabled IN (0,1)),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (chat_id,user_id)
);
CREATE INDEX idx_chat_user_state_user ON chat_user_state(user_id,updated_at DESC);

CREATE TABLE chat_messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    message_seq INTEGER NOT NULL CHECK (message_seq >= 1),
    author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    body TEXT CHECK (body IS NULL OR length(body) BETWEEN 1 AND 4000),
    reply_to_message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL,
    reply_snapshot_json TEXT,
    create_payload_hash TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    deletion_kind TEXT CHECK (deletion_kind IS NULL OR deletion_kind IN ('unsent','moderated')),
    UNIQUE (chat_id,message_seq),
    CHECK ((deleted_at IS NULL AND body IS NOT NULL AND deletion_kind IS NULL)
        OR (deleted_at IS NOT NULL AND body IS NULL AND deletion_kind IS NOT NULL))
);
CREATE INDEX idx_chat_messages_page ON chat_messages(chat_id,message_seq DESC);
CREATE INDEX idx_chat_messages_author ON chat_messages(author_user_id,created_at DESC);

CREATE TABLE chat_message_reactions (
    message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reaction TEXT NOT NULL CHECK (reaction IN ('like','love','laugh','wow','sad','angry')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (message_id,user_id)
);
CREATE INDEX idx_chat_message_reactions_user ON chat_message_reactions(user_id,message_id);

CREATE TABLE chat_events (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    event_seq INTEGER NOT NULL CHECK (event_seq >= 1),
    event_type TEXT NOT NULL CHECK (event_type IN (
        'message.created','message.updated','message.unsent','message.reaction.updated',
        'chat.updated','chat.members.updated','chat.read.updated'
    )),
    actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    entity_id TEXT,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    PRIMARY KEY (chat_id,event_seq)
);
CREATE INDEX idx_chat_events_entity ON chat_events(chat_id,entity_id,event_seq DESC);

-- Restricted moderation evidence. Application user routes never select from this table.
CREATE TABLE chat_message_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    message_version INTEGER NOT NULL,
    author_user_id TEXT NOT NULL,
    body TEXT,
    reply_snapshot_json TEXT,
    action TEXT NOT NULL CHECK (action IN ('edit','unsend','moderate')),
    actor_user_id TEXT,
    captured_at TEXT NOT NULL,
    retain_until TEXT NOT NULL
);
CREATE INDEX idx_chat_message_audit_retention ON chat_message_audit(retain_until,id);
CREATE INDEX idx_chat_message_audit_message ON chat_message_audit(message_id,captured_at DESC);

CREATE TABLE chat_blocks (
    blocker_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (blocker_user_id,blocked_user_id),
    CHECK (blocker_user_id <> blocked_user_id)
);
CREATE INDEX idx_chat_blocks_reverse ON chat_blocks(blocked_user_id,blocker_user_id);

CREATE TABLE chat_reports (
    id TEXT PRIMARY KEY,
    reporter_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    chat_id TEXT REFERENCES chats(id) ON DELETE SET NULL,
    message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL,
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
CREATE INDEX idx_chat_reports_queue ON chat_reports(status,created_at DESC,id DESC);
CREATE INDEX idx_chat_reports_message ON chat_reports(message_id,created_at DESC);
CREATE UNIQUE INDEX idx_chat_reports_reporter_message
    ON chat_reports(reporter_user_id,message_id)
    WHERE reporter_user_id IS NOT NULL AND message_id IS NOT NULL;

CREATE TABLE chat_socket_tickets (
    token_hash TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_chat_socket_tickets_expiry ON chat_socket_tickets(expires_at);

CREATE TABLE chat_push_devices (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    platform TEXT NOT NULL CHECK (platform IN ('android','ios','web')),
    provider_token TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id,device_id),
    UNIQUE (provider_token)
);
CREATE UNIQUE INDEX idx_chat_push_devices_device_id ON chat_push_devices(device_id);

CREATE TABLE chat_push_outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    event_seq INTEGER NOT NULL,
    target_user_id TEXT,
    payload_json TEXT NOT NULL,
    available_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    claim_token TEXT,
    claimed_until TEXT,
    delivered_at TEXT,
    last_error TEXT,
    CHECK (
        (claim_token IS NULL AND claimed_until IS NULL)
        OR (claim_token IS NOT NULL AND claimed_until IS NOT NULL)
    )
);
CREATE UNIQUE INDEX idx_chat_push_outbox_event_target
    ON chat_push_outbox(chat_id,event_seq,COALESCE(target_user_id,''));
CREATE INDEX idx_chat_push_outbox_ready
    ON chat_push_outbox(available_at,id) WHERE delivered_at IS NULL;
CREATE INDEX idx_chat_push_outbox_delivered
    ON chat_push_outbox(delivered_at,id) WHERE delivered_at IS NOT NULL;
CREATE INDEX idx_chat_push_outbox_terminal
    ON chat_push_outbox(available_at,id) WHERE delivered_at IS NULL AND attempts>=5;

CREATE TABLE chat_push_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    outbox_id INTEGER NOT NULL REFERENCES chat_push_outbox(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','delivered','failed','invalid_token')),
    provider_message_id TEXT,
    detail TEXT,
    available_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    created_at TEXT NOT NULL
);
CREATE INDEX idx_chat_push_receipts_outbox ON chat_push_receipts(outbox_id,id);
CREATE UNIQUE INDEX idx_chat_push_receipts_device
    ON chat_push_receipts(outbox_id,user_id,device_id);
CREATE INDEX idx_chat_push_receipts_pending
    ON chat_push_receipts(available_at,id) WHERE status='pending';

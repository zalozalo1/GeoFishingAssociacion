-- Social activity and chat messages share the existing Expo device/outbox/receipt
-- pipeline.  The historical `chat_` table prefix is retained so deployed clients and
-- account-cleanup code do not need a destructive rename, but the outbox can now carry
-- either a chat burst or one version of a durable social notification.
PRAGMA foreign_keys = ON;

CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('trip_reaction','trip_comment','comment_reply')),
    trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    comment_id TEXT REFERENCES trip_comments(id) ON DELETE CASCADE,
    reaction TEXT CHECK (reaction IS NULL OR reaction IN ('like','fish','fire','wow')),
    dedupe_key TEXT NOT NULL UNIQUE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    read_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (target_user_id <> actor_user_id),
    CHECK (
        (kind='trip_reaction' AND comment_id IS NULL AND reaction IS NOT NULL)
        OR (kind IN ('trip_comment','comment_reply') AND comment_id IS NOT NULL AND reaction IS NULL)
    )
);

CREATE INDEX idx_notifications_target_page
    ON notifications(target_user_id,updated_at DESC,id DESC);
CREATE INDEX idx_notifications_target_unread
    ON notifications(target_user_id,updated_at DESC,id DESC) WHERE read_at IS NULL;

-- Rebuild the outbox so chat fields can be nullable for social activity.  Existing
-- undelivered chat rows remain deliverable and begin as one-message bursts.
CREATE TABLE chat_push_outbox_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_type TEXT NOT NULL DEFAULT 'chat' CHECK (source_type IN ('chat','social')),
    chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE,
    first_event_seq INTEGER,
    event_seq INTEGER,
    notification_id INTEGER REFERENCES notifications(id) ON DELETE CASCADE,
    notification_version INTEGER,
    target_user_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    notification_count INTEGER NOT NULL DEFAULT 1 CHECK (notification_count >= 1),
    available_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    delivery_started_at TEXT,
    claim_token TEXT,
    claimed_until TEXT,
    delivered_at TEXT,
    last_error TEXT,
    CHECK (
        (claim_token IS NULL AND claimed_until IS NULL)
        OR (claim_token IS NOT NULL AND claimed_until IS NOT NULL)
    ),
    CHECK (
        (source_type='chat' AND chat_id IS NOT NULL AND event_seq IS NOT NULL
            AND notification_id IS NULL
            AND notification_version IS NULL)
        OR
        (source_type='social' AND chat_id IS NULL AND first_event_seq IS NULL
            AND event_seq IS NULL AND notification_id IS NOT NULL
            AND notification_version IS NOT NULL)
    )
);

INSERT INTO chat_push_outbox_new(
    id,source_type,chat_id,first_event_seq,event_seq,notification_id,
    notification_version,target_user_id,payload_json,notification_count,available_at,
    attempts,delivery_started_at,claim_token,claimed_until,delivered_at,last_error
)
SELECT id,'chat',chat_id,event_seq,event_seq,NULL,NULL,target_user_id,payload_json,1,
       available_at,attempts,
       CASE WHEN attempts>0 OR claim_token IS NOT NULL OR delivered_at IS NOT NULL
            THEN available_at ELSE NULL END,
       claim_token,claimed_until,delivered_at,last_error
FROM chat_push_outbox;

CREATE TABLE chat_push_receipts_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    outbox_id INTEGER NOT NULL REFERENCES chat_push_outbox_new(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','delivered','failed','invalid_token')),
    provider_message_id TEXT,
    detail TEXT,
    available_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    created_at TEXT NOT NULL
);

INSERT INTO chat_push_receipts_new(
    id,outbox_id,user_id,device_id,status,provider_message_id,detail,available_at,attempts,created_at
)
SELECT id,outbox_id,user_id,device_id,status,provider_message_id,detail,available_at,attempts,created_at
FROM chat_push_receipts;

DROP TABLE chat_push_receipts;
DROP TABLE chat_push_outbox;
ALTER TABLE chat_push_outbox_new RENAME TO chat_push_outbox;
ALTER TABLE chat_push_receipts_new RENAME TO chat_push_receipts;

CREATE UNIQUE INDEX idx_chat_push_outbox_event_target
    ON chat_push_outbox(chat_id,event_seq,target_user_id) WHERE source_type='chat';
CREATE UNIQUE INDEX idx_chat_push_outbox_pending_chat
    ON chat_push_outbox(chat_id,target_user_id)
    WHERE source_type='chat' AND delivered_at IS NULL AND delivery_started_at IS NULL;
CREATE UNIQUE INDEX idx_chat_push_outbox_notification_version
    ON chat_push_outbox(notification_id,notification_version) WHERE source_type='social';
CREATE INDEX idx_chat_push_outbox_ready
    ON chat_push_outbox(available_at,id) WHERE delivered_at IS NULL;
CREATE INDEX idx_chat_push_outbox_delivered
    ON chat_push_outbox(delivered_at,id) WHERE delivered_at IS NOT NULL;
CREATE INDEX idx_chat_push_outbox_terminal
    ON chat_push_outbox(available_at,id) WHERE delivered_at IS NULL AND attempts>=5;

CREATE INDEX idx_chat_push_receipts_outbox ON chat_push_receipts(outbox_id,id);
CREATE UNIQUE INDEX idx_chat_push_receipts_device
    ON chat_push_receipts(outbox_id,user_id,device_id);
CREATE INDEX idx_chat_push_receipts_pending
    ON chat_push_receipts(available_at,id) WHERE status='pending';

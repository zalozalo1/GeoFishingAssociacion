-- One-time release reset for the geofishing D1 database. Keep the migration ledger,
-- schema, triggers, and D1 internal tables. Run only after identifying the remote DB
-- and exporting a backup. The API must be quiescent while this file is executed.
PRAGMA defer_foreign_keys = ON;

DELETE FROM chat_push_receipts;
DELETE FROM chat_push_outbox;
DELETE FROM chat_push_devices;
DELETE FROM chat_socket_tickets;
DELETE FROM chat_message_reactions;
DELETE FROM chat_attachments;
DELETE FROM chat_reports;
DELETE FROM chat_message_audit;
DELETE FROM chat_events;
DELETE FROM chat_user_state;
DELETE FROM chat_members;
DELETE FROM chat_messages;
DELETE FROM chat_blocks;
DELETE FROM notifications;
DELETE FROM chats;
DELETE FROM trip_reactions;
DELETE FROM trip_comments;
DELETE FROM photos;
DELETE FROM trips;
DELETE FROM fishing_spots;
DELETE FROM orphaned_objects;
DELETE FROM password_resets;
DELETE FROM pending_registrations;
DELETE FROM rate_limits;
DELETE FROM refresh_tokens;
DELETE FROM users;

DELETE FROM sqlite_sequence WHERE name <> 'd1_migrations';

-- The fixed public room is a schema-level application invariant (migration 0017).
INSERT INTO chats(id, kind, title, direct_key, created_by_user_id,
                  next_message_seq, next_event_seq, created_at, updated_at)
VALUES('00000000-0000-4000-8000-0000000000c1', 'community',
       'GeoFishing Community', NULL, NULL, 1, 1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

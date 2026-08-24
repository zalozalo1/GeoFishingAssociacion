-- A trip can be fished on several baits, so one bait column can no longer hold the truth.
-- `initial_bait` and `current_bait` stay NOT NULL and keep receiving the comma-joined
-- legacy spelling, which is exactly what the old single-value contract meant; `baits_json`
-- is the canonical list. Retiring the two legacy columns needs its own migration.
ALTER TABLE trips ADD COLUMN baits_json TEXT NOT NULL DEFAULT '[]';

UPDATE trips
    SET baits_json = json_array(initial_bait)
    WHERE baits_json = '[]' AND initial_bait <> '';

-- Members tagged as fishing companions, stored as a `[{"id","name"}]` snapshot rather than
-- as bare ids. The name is copied from `users` at write time and never trusted from the
-- client, so a feed page renders companions with no extra lookup: resolving ids per trip
-- would add a fan-out query to every read of the shared journal, and D1 caps how many
-- parameters one statement may bind. Guests without an account stay in `participants_json`.
ALTER TABLE trips ADD COLUMN participant_members_json TEXT NOT NULL DEFAULT '[]';

-- The member picker searches active accounts by name and orders by it. Without this the
-- directory query sorts a full table scan on every keystroke.
CREATE INDEX IF NOT EXISTS idx_users_active_name ON users(status, name);

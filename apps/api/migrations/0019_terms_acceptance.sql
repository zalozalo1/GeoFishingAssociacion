-- A signup is only eligible to become an account after explicit agreement to the current
-- terms and privacy policy. Email verification happens later, so pending registrations
-- retain the same evidence until they become a user account.
ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;
ALTER TABLE users ADD COLUMN terms_version TEXT;

ALTER TABLE pending_registrations ADD COLUMN terms_accepted_at TEXT;
ALTER TABLE pending_registrations ADD COLUMN terms_version TEXT;

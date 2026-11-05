-- A one-time recovery code she writes down: sets a new password without an SMS (P46).
-- Only an argon2id hash is kept, like the password.
ALTER TABLE users
  ADD COLUMN recovery_hash        text,
  ADD COLUMN recovery_created_at  timestamptz;

-- Step 2: every number is encrypted now. Make the new columns required and remove the plain ones.
ALTER TABLE users
  ALTER COLUMN phone_enc SET NOT NULL,
  ALTER COLUMN phone_idx SET NOT NULL,
  ADD CONSTRAINT users_phone_idx_key UNIQUE (phone_idx),
  DROP COLUMN phone;

ALTER TABLE contacts
  ALTER COLUMN phone_enc SET NOT NULL,
  ALTER COLUMN phone_idx SET NOT NULL,
  ADD CONSTRAINT contacts_user_phone_idx_key UNIQUE (user_id, phone_idx),
  DROP COLUMN phone;

ALTER TABLE alert_contacts
  ALTER COLUMN contact_phone_enc SET NOT NULL,
  ALTER COLUMN contact_phone_idx SET NOT NULL,
  DROP COLUMN contact_phone;
CREATE INDEX alert_contacts_phone_idx ON alert_contacts (alert_id, contact_phone_idx);

-- Short-lived lockout counters: start fresh rather than convert.
DELETE FROM login_failures;
ALTER TABLE login_failures ALTER COLUMN phone_idx SET NOT NULL, DROP COLUMN phone;
CREATE INDEX login_failures_phone_idx_idx ON login_failures (phone_idx, failed_at);

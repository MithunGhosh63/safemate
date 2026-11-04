-- @hook  (data-migrations.ts encrypts the existing numbers in the same transaction)
-- Phone numbers are stored encrypted (AES-256-GCM, key derived from APP_SECRET) with a keyed
-- HMAC "blind index" for lookups and uniqueness. Step 1: new columns.
ALTER TABLE users          ADD COLUMN phone_enc bytea, ADD COLUMN phone_idx bytea;
ALTER TABLE contacts       ADD COLUMN phone_enc bytea, ADD COLUMN phone_idx bytea;
ALTER TABLE alert_contacts ADD COLUMN contact_phone_enc bytea, ADD COLUMN contact_phone_idx bytea;
ALTER TABLE login_failures ADD COLUMN phone_idx bytea;

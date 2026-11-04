-- Server SMS: one-time codes (password reset, phone verification), a send log for the daily
-- limit, and markers so nobody gets the same SMS twice.
ALTER TABLE users ADD COLUMN phone_verified_at timestamptz;

CREATE TABLE phone_codes (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_idx   bytea       NOT NULL,                 -- blind index of the number (never the number)
  purpose     text        NOT NULL CHECK (purpose IN ('reset', 'verify')),
  code_hash   bytea       NOT NULL,                 -- HMAC of the code (never the code)
  attempts    int         NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX phone_codes_lookup ON phone_codes (phone_idx, purpose, created_at DESC);

CREATE TABLE sms_log (
  id          bigserial   PRIMARY KEY,
  to_idx      bytea       NOT NULL,
  purpose     text        NOT NULL,
  ok          boolean     NOT NULL,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sms_log_created ON sms_log (created_at);

ALTER TABLE contacts       ADD COLUMN invite_sms_at timestamptz;
ALTER TABLE alert_contacts ADD COLUMN server_sms_at timestamptz;

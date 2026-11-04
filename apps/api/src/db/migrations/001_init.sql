-- SafeMate initial schema
-- Principles: minimum data, everything owned by the user is deleted with the user (ON DELETE CASCADE),
-- tokens and passwords are never stored in plain text.

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text        NOT NULL,
  phone          text        NOT NULL UNIQUE,          -- E.164, +8801XXXXXXXXX
  password_hash  text        NOT NULL,                 -- argon2id
  language       text        NOT NULL DEFAULT 'bn' CHECK (language IN ('bn','en')),
  escalate_after_sec   int   NOT NULL DEFAULT 120 CHECK (escalate_after_sec BETWEEN 30 AND 900),
  initial_notify_count int   NOT NULL DEFAULT 2   CHECK (initial_notify_count BETWEEN 1 AND 5),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   bytea       NOT NULL UNIQUE,            -- sha256(session token)
  user_agent   text,
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

-- Failed login tracking (per phone) for lockout
CREATE TABLE login_failures (
  phone       text        NOT NULL,
  failed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_phone_idx ON login_failures(phone, failed_at);

CREATE TABLE contacts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           text        NOT NULL,
  phone          text        NOT NULL,
  relation       text        NOT NULL DEFAULT 'family',
  priority       int         NOT NULL,                 -- 1 = alerted first
  invite_version int         NOT NULL DEFAULT 1,       -- bump to invalidate old invite links
  accepted_at    timestamptz,                          -- contact opened invite link and agreed
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, phone)
);
CREATE INDEX contacts_user_idx ON contacts(user_id, priority);

CREATE TABLE push_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id  uuid        REFERENCES contacts(id) ON DELETE CASCADE,
  user_id     uuid        REFERENCES users(id) ON DELETE CASCADE,  -- owner's own devices
  endpoint    text        NOT NULL UNIQUE,
  p256dh      text        NOT NULL,
  auth        text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((contact_id IS NULL) <> (user_id IS NULL))
);

CREATE TABLE devices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name              text        NOT NULL,
  secret_enc        bytea       NOT NULL,              -- AES-256-GCM encrypted device secret
  battery_pct       int,
  firmware          text,
  rssi              int,
  last_seen_at      timestamptz,
  revoked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX devices_user_idx ON devices(user_id);

-- Replay protection for signed device requests
CREATE TABLE device_nonces (
  device_id  uuid        NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  nonce      text        NOT NULL,
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, nonce)
);

CREATE TABLE alerts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id          uuid        REFERENCES devices(id) ON DELETE SET NULL,
  client_ref         text,                                -- device-side id for idempotency
  source             text        NOT NULL CHECK (source IN ('device_button','device_motion','device_test','app_button','app_test')),
  status             text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','acknowledged','resolved')),
  started_at         timestamptz NOT NULL DEFAULT now(),
  acknowledged_at    timestamptz,
  resolved_at        timestamptz,
  resolve_reason     text        CHECK (resolve_reason IN ('safe','false_alarm')),
  battery_pct        int,
  escalation_level   int         NOT NULL DEFAULT 0,       -- how many escalation rounds happened
  last_lat           double precision,
  last_lng           double precision,
  last_accuracy      double precision,
  last_located_at    timestamptz,
  UNIQUE (device_id, client_ref)
);
CREATE INDEX alerts_user_idx ON alerts(user_id, started_at DESC);
-- only one open alert per user at a time
CREATE UNIQUE INDEX alerts_one_open_per_user ON alerts(user_id) WHERE status <> 'resolved';

CREATE TABLE alert_locations (
  id           bigserial PRIMARY KEY,
  alert_id     uuid        NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  lat          double precision NOT NULL,
  lng          double precision NOT NULL,
  accuracy     double precision,
  source       text        NOT NULL,                     -- 'device' | 'browser'
  recorded_at  timestamptz NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alert_locations_alert_idx ON alert_locations(alert_id, recorded_at);

-- One row per (alert, contact): notification + acknowledgement state.
CREATE TABLE alert_contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id     uuid        NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  contact_id   uuid        REFERENCES contacts(id) ON DELETE SET NULL,
  contact_name text        NOT NULL,                     -- snapshot, so history survives contact deletion
  contact_phone text       NOT NULL,
  relation     text        NOT NULL,
  priority     int         NOT NULL,
  tier         int,                                      -- escalation round in which they were notified
  notified_at  timestamptz,
  sms_requested_at timestamptz,                          -- device was asked to SMS this contact
  sms_sent_at  timestamptz,                              -- device confirmed the SMS was sent
  opened_at    timestamptz,
  ack_type     text        CHECK (ack_type IN ('coming','cant_help')),
  ack_at       timestamptz,
  UNIQUE (alert_id, contact_id)
);
CREATE INDEX alert_contacts_alert_idx ON alert_contacts(alert_id, priority);

-- Append-only log of what happened during an alert (audit trail / evidence)
CREATE TABLE alert_events (
  id        bigserial PRIMARY KEY,
  alert_id  uuid        NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  type      text        NOT NULL,
  data      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alert_events_alert_idx ON alert_events(alert_id, id);

-- Security-relevant account events
CREATE TABLE security_events (
  id        bigserial PRIMARY KEY,
  user_id   uuid        REFERENCES users(id) ON DELETE CASCADE,
  type      text        NOT NULL,
  ip        inet,
  data      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_events_user_idx ON security_events(user_id, at DESC);

-- Small, reliable job queue (escalation timers, cleanup). Survives server restarts.
CREATE TABLE jobs (
  id           bigserial PRIMARY KEY,
  kind         text        NOT NULL,
  payload      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  run_at       timestamptz NOT NULL,
  locked_until timestamptz,
  attempts     int         NOT NULL DEFAULT 0,
  last_error   text,
  done_at      timestamptz
);
CREATE INDEX jobs_due_idx ON jobs(run_at) WHERE done_at IS NULL;

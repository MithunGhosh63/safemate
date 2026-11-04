-- Sound recorded by her phone during an alert (opt-in): evidence for her people, and later
-- for police or a lawyer. Each clip is encrypted with its own derived key; deleted with the
-- location trail 30 days after the alert ends.
ALTER TABLE users ADD COLUMN record_audio boolean NOT NULL DEFAULT false;

CREATE TABLE alert_audio (
  id           bigserial   PRIMARY KEY,
  alert_id     uuid        NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  seq          int         NOT NULL,
  mime         text        NOT NULL,
  duration_ms  int         NOT NULL,
  data         bytea       NOT NULL,              -- AES-256-GCM, see Keys.sealBytes
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (alert_id, seq)
);

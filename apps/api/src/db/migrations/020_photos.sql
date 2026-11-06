-- Photos she takes during an alert (a number plate, a face, the place): evidence that is on the
-- server the moment it is taken, so a taken phone loses nothing. Encrypted like the sound
-- clips; her people see them while the alert is on; deleted 30 days after the alert ends.
CREATE TABLE alert_photos (
  id          uuid        PRIMARY KEY,
  alert_id    uuid        NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  mime        text        NOT NULL,
  bytes       int         NOT NULL,
  data        bytea       NOT NULL,              -- AES-256-GCM, see Keys.sealBytes
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX alert_photos_alert ON alert_photos (alert_id, created_at);

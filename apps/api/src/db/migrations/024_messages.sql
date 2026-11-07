-- Short messages between her and her people while an alert or a safe trip is on.
-- Text and sender name are sealed like names (enc1:). Trip messages go when the trip ends;
-- alert messages 30 days after the alert ends.
CREATE TABLE messages (
  id          bigserial   PRIMARY KEY,
  alert_id    uuid        REFERENCES alerts(id) ON DELETE CASCADE,
  trip_id     uuid        REFERENCES trips(id) ON DELETE CASCADE,
  -- null: from her; otherwise the alert_contacts row or the trip_followers row that wrote it
  sender_id   uuid,
  sender_name text        NOT NULL,
  body        text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((alert_id IS NULL) <> (trip_id IS NULL))
);
CREATE INDEX messages_alert ON messages (alert_id, id) WHERE alert_id IS NOT NULL;
CREATE INDEX messages_trip ON messages (trip_id, id) WHERE trip_id IS NOT NULL;

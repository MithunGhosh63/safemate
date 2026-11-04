-- People she lets follow a safe trip live. Each gets a signed link that works while the trip is
-- on and a few hours after (to see "arrived safely"); her location is shown only while it is on.
CREATE TABLE trip_followers (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id       uuid        NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  contact_id    uuid        REFERENCES contacts(id) ON DELETE SET NULL,
  contact_name  text        NOT NULL,
  pushed_at     timestamptz,                -- told by notification
  sms_at        timestamptz,                -- told by SMS from the server
  opened_at     timestamptz,
  UNIQUE (trip_id, contact_id)
);

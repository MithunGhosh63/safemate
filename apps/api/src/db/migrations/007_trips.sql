-- Safe trip: she says how long she needs to get somewhere. If she has not checked in a few
-- minutes after that, the server starts an alert for her (it needs nothing from her phone).
ALTER TABLE alerts DROP CONSTRAINT alerts_source_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_source_check
  CHECK (source IN ('device_button','device_motion','device_test','app_button','app_test','trip_timer'));

CREATE TABLE trips (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note             text,                                  -- "Home from campus"; cleared when the trip ends
  started_at       timestamptz NOT NULL DEFAULT now(),
  due_at           timestamptz NOT NULL,
  grace_sec        int         NOT NULL,
  extend_count     int         NOT NULL DEFAULT 0,
  reminded_at      timestamptz,
  ended_at         timestamptz,
  end_reason       text        CHECK (end_reason IN ('arrived','cancelled','alerted')),
  alert_id         uuid        REFERENCES alerts(id) ON DELETE SET NULL,
  -- last place her phone reported during the trip; cleared when the trip ends
  last_lat         double precision,
  last_lng         double precision,
  last_accuracy    double precision,
  last_located_at  timestamptz
);
-- one trip at a time
CREATE UNIQUE INDEX trips_one_open_per_user ON trips(user_id) WHERE ended_at IS NULL;
CREATE INDEX trips_alert_idx ON trips(alert_id) WHERE alert_id IS NOT NULL;

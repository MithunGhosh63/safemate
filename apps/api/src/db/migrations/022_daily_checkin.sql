-- Daily check-in (off until she turns it on): at a time she picks, SafeMate asks
-- "Are you home safe?". One tap answers. No answer in 30 minutes: her people are alerted.
ALTER TABLE users
  ADD COLUMN checkin_on   boolean  NOT NULL DEFAULT false,
  ADD COLUMN checkin_time time     NOT NULL DEFAULT '22:00',
  -- bit n = day n of the week, 0 = Sunday (as JavaScript and Postgres count them); 127 = every day
  ADD COLUMN checkin_days smallint NOT NULL DEFAULT 127 CHECK (checkin_days BETWEEN 1 AND 127);

-- One row per day she was asked (or said "not today" before it).
CREATE TABLE checkins (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         date        NOT NULL,          -- the day in Bangladesh it belongs to
  asked_at    timestamptz,                   -- null: she skipped it before it was asked
  due_at      timestamptz,                   -- her people are alerted at this time without an answer
  snoozes     smallint    NOT NULL DEFAULT 0,
  answer      text        CHECK (answer IN ('home', 'skipped', 'unreached')),
  answered_at timestamptz,
  alert_id    uuid        REFERENCES alerts(id) ON DELETE SET NULL,
  UNIQUE (user_id, day)
);

ALTER TABLE alerts DROP CONSTRAINT alerts_source_check;
ALTER TABLE alerts ADD CONSTRAINT alerts_source_check
  CHECK (source IN ('device_button','device_motion','device_test','app_button','app_test','trip_timer','daily_checkin'));

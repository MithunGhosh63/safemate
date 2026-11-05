-- "Where are you?": one of her people asks, she can share her location with that person for
-- 15 minutes or ignore it. The person only sees whether she is sharing, never that she said no.
CREATE TABLE locate_requests (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id    uuid        NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  contact_name  text        NOT NULL,
  asked_at      timestamptz NOT NULL DEFAULT now(),
  answered_at   timestamptz,                -- shared or "not now"
  shared_until  timestamptz,                -- set when she shares; her location is shown until then
  lat           double precision,
  lng           double precision,
  accuracy      real,
  located_at    timestamptz
);
CREATE INDEX locate_requests_contact ON locate_requests (contact_id, asked_at DESC);
CREATE INDEX locate_requests_user ON locate_requests (user_id, asked_at DESC);

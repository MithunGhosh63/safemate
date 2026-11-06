-- Problems the app hit on people's phones (crashes, uncaught errors), grouped by kind.
-- No personal data: the text is scrubbed of numbers and links' secret parts on the phone and again here.
CREATE TABLE client_errors (
  fingerprint  text        PRIMARY KEY,
  kind         text        NOT NULL,
  message      text        NOT NULL,
  stack        text,
  path         text,
  browser      text,
  os           text,
  build        text,
  count        integer     NOT NULL DEFAULT 1,
  first_at     timestamptz NOT NULL DEFAULT now(),
  last_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_errors_last ON client_errors (last_at DESC);

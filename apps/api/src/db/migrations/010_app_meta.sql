-- Small settings the server keeps about itself. "key_id" is a public fingerprint of APP_SECRET:
-- it lets the server notice a wrong or changed key before writing data with it.
CREATE TABLE app_meta (
  key    text PRIMARY KEY,
  value  text NOT NULL
);

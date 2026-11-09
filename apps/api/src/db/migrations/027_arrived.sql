-- "I've arrived": who she tells with one tap (remembered on her account). Nothing about the
-- message itself is stored.
ALTER TABLE users ADD COLUMN arrived_to uuid[] NOT NULL DEFAULT '{}';

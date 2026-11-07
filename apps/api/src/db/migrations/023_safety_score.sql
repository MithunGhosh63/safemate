-- Home shows a safety score (how ready SafeMate is to reach her people). She can hide it.
ALTER TABLE users ADD COLUMN show_safety_score boolean NOT NULL DEFAULT true;

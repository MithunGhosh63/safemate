-- Monthly "test your SafeMate" reminder: when she was last reminded, so it goes at most once a month.
ALTER TABLE users ADD COLUMN test_reminded_at timestamptz;

-- She has an alert PIN but ended the alert with her account password instead (P28).
-- Her phone shows nothing different; her people are asked to check on her.
ALTER TABLE alerts ADD COLUMN ended_by_password boolean NOT NULL DEFAULT false;

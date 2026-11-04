-- Her name in English letters for SMS (the Guard's SIM800L and plain SMS can't carry Bangla letters).
ALTER TABLE users ADD COLUMN sms_name text CHECK (sms_name IS NULL OR length(sms_name) <= 24);

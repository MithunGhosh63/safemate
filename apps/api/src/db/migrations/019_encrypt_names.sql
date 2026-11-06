-- @hook  (data-migrations.ts seals the existing names in the same transaction)
-- Names (hers and her people's) and trip notes are stored encrypted, like phone numbers (P15).
-- They stay text ("enc1:..."), so SQL can still copy them between tables. The "Name in SMS"
-- length limit moves to the input check (a sealed value is longer than 24 characters).
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_sms_name_check;

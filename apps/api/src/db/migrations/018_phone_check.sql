-- The contact says whether the number she saved for them is right (on their invite page).
-- "wrong" warns her before an emergency: SMS to a wrong number reaches nobody. Cleared when she edits the number.
ALTER TABLE contacts
  ADD COLUMN phone_check       text CHECK (phone_check IN ('ok', 'wrong')),
  ADD COLUMN phone_checked_at  timestamptz;

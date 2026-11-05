-- A contact who said "I'm coming" can share where they are, so she sees how far away help is.
-- Shown only to her, only while the alert is open; cleared when it ends.
ALTER TABLE alert_contacts
  ADD COLUMN helper_lat         double precision,
  ADD COLUMN helper_lng         double precision,
  ADD COLUMN helper_accuracy    real,
  ADD COLUMN helper_located_at  timestamptz;

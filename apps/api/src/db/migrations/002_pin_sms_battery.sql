-- English is the default interface language (users can switch to Bangla).
ALTER TABLE users ALTER COLUMN language SET DEFAULT 'en';

-- Alert PIN (optional). Ending an alert from the app then needs the safe PIN.
-- The duress PIN makes the alert look ended on her phone while it keeps going for her contacts.
ALTER TABLE users
  ADD COLUMN safe_pin_hash   text,
  ADD COLUMN duress_pin_hash text,
  ADD CONSTRAINT users_pins_together CHECK ((safe_pin_hash IS NULL) = (duress_pin_hash IS NULL));

ALTER TABLE alerts
  -- when she entered the duress PIN
  ADD COLUMN duress_at          timestamptz,
  -- true while her own app must show the alert as ended
  ADD COLUMN hidden_from_owner  boolean NOT NULL DEFAULT false,
  -- contacts were warned once that her battery is low
  ADD COLUMN battery_warned_at  timestamptz;

-- She opened her SMS app to text this contact (from the alert screen, or offline).
ALTER TABLE alert_contacts ADD COLUMN owner_sms_at timestamptz;

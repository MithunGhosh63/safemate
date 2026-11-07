-- Live location sharing: a trip of kind 'share'. Her chosen people see where she is until the time
-- ends or she stops. No reminder and no alert: at its time it just ends ('expired').
ALTER TABLE trips ADD COLUMN kind text NOT NULL DEFAULT 'trip' CHECK (kind IN ('trip','share'));
ALTER TABLE trips DROP CONSTRAINT trips_end_reason_check;
ALTER TABLE trips ADD CONSTRAINT trips_end_reason_check CHECK (end_reason IN ('arrived','cancelled','alerted','expired'));

-- She deleted an alert from her history. Normally the alert is deleted for real; a still-running
-- silent (duress) alert, or a delete confirmed with the duress PIN, is only hidden from her.
ALTER TABLE alerts ADD COLUMN owner_deleted_at timestamptz;

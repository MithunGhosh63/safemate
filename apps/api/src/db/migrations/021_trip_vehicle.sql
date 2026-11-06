-- Safe trip: the vehicle she is in (number, and a photo of the number plate), both optional.
-- Sealed like the note; cleared when the trip ends. If she misses her check-in, the plate
-- photo becomes one of the alert's photos.
ALTER TABLE trips
  ADD COLUMN vehicle            text,
  ADD COLUMN vehicle_photo      bytea,
  ADD COLUMN vehicle_photo_mime text;

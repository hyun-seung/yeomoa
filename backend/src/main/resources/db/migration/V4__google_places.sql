-- Google content stays in browser memory; only the durable ID may be saved.
ALTER TABLE places ADD COLUMN google_place_id text
 CHECK(google_place_id IS NULL OR google_place_id ~ '^[A-Za-z0-9_-]{1,255}$');

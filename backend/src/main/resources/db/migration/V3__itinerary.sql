-- One revision guards every day's manual order, including cross-day moves.
CREATE TABLE itinerary_versions (
 trip_id text PRIMARY KEY REFERENCES trips ON DELETE CASCADE,
 version bigint NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 9007199254740991)
);
INSERT INTO itinerary_versions(trip_id) SELECT id FROM trips;
ALTER TABLE places ADD CONSTRAINT places_trip_id_id UNIQUE(trip_id,id);
CREATE TABLE itinerary_entries (
 id text PRIMARY KEY, trip_id text NOT NULL REFERENCES itinerary_versions(trip_id) ON DELETE CASCADE,
 creator_id text NOT NULL REFERENCES users,
 day text NOT NULL CHECK(day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
 place_id text, place_name text,
 local_time text CHECK(local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'), zone text,
 duration_minutes integer CHECK(duration_minutes BETWEEN 1 AND 1440),
 position integer CHECK(position BETWEEN 0 AND 299), deleted boolean NOT NULL DEFAULT false, created_at bigint NOT NULL,
 FOREIGN KEY(trip_id,place_id) REFERENCES places(trip_id,id),
 CHECK((place_id IS NULL)=(place_name IS NULL)),
 CHECK((local_time IS NULL)=(zone IS NULL)),
 CHECK((position IS NULL)=deleted),
 UNIQUE(trip_id,day,position) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX itinerary_entries_trip ON itinerary_entries(trip_id,day,position);

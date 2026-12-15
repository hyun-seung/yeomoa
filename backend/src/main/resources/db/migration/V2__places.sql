CREATE TABLE places (
 id text PRIMARY KEY, trip_id text NOT NULL REFERENCES trips ON DELETE CASCADE,
 creator_id text NOT NULL REFERENCES users,
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
 category text NOT NULL DEFAULT 'other' CHECK(category IN ('food','cafe','stay','sight','shopping','other')),
 address text CHECK(address IS NULL OR length(address) BETWEEN 1 AND 200),
 version bigint NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 9007199254740991),
 deleted boolean NOT NULL DEFAULT false, created_at bigint NOT NULL
);
CREATE INDEX places_trip ON places(trip_id,deleted,created_at,id);

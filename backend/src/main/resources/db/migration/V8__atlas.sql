-- A mark belongs to one membership. Removing an itinerary entry must not rewrite a personal visit.
CREATE TABLE atlas_marks (
    trip_id text NOT NULL,
    user_id text NOT NULL,
    source_key text NOT NULL CHECK (source_key ~ '^(destination|plan:[a-zA-Z0-9-]+|place:[a-zA-Z0-9-]+)$'),
    region text,
    visited boolean NOT NULL,
    label text,
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    PRIMARY KEY (user_id, trip_id, source_key),
    FOREIGN KEY (trip_id, user_id) REFERENCES memberships(trip_id, user_id) ON DELETE CASCADE,
    CHECK ((NOT visited OR region IS NOT NULL) AND visited = (label IS NOT NULL))
);

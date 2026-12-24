-- Keep an unselected row for version checks after a vote is withdrawn.
CREATE TABLE place_votes (
    trip_id text NOT NULL,
    place_id text NOT NULL,
    user_id text NOT NULL,
    selected boolean NOT NULL,
    version bigint NOT NULL CHECK (version BETWEEN 2 AND 9007199254740991),
    PRIMARY KEY (trip_id, place_id, user_id),
    FOREIGN KEY (trip_id, place_id) REFERENCES places(trip_id, id) ON DELETE CASCADE,
    FOREIGN KEY (trip_id, user_id) REFERENCES memberships(trip_id, user_id) ON DELETE CASCADE
);
CREATE INDEX place_votes_by_member ON place_votes(trip_id, user_id);

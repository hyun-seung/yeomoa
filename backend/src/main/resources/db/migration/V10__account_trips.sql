-- Keep the member identity for historical foreign keys after removing account access.
ALTER TABLE users ADD COLUMN account_version bigint NOT NULL DEFAULT 1
    CHECK (account_version BETWEEN 1 AND 9007199254740991);
ALTER TABLE memberships
    ADD COLUMN archived boolean NOT NULL DEFAULT false,
    ADD COLUMN archive_version bigint NOT NULL DEFAULT 1 CHECK (archive_version BETWEEN 1 AND 9007199254740991),
    ADD COLUMN departed boolean NOT NULL DEFAULT false,
    ADD CHECK (NOT departed OR role = 'viewer');
CREATE INDEX sessions_user ON sessions(user_id);

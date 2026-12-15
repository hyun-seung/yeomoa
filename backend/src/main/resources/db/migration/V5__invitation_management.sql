ALTER TABLE invitations
 ADD COLUMN id text NOT NULL DEFAULT gen_random_uuid()::text,
 ADD COLUMN version bigint NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 9007199254740991),
 ADD COLUMN revoked_at bigint,
 ADD CONSTRAINT invitations_id_unique UNIQUE(id),
 ADD CONSTRAINT invitations_revocation CHECK(revoked_at IS NULL OR (revoked_at>=0 AND used_by IS NULL));
CREATE INDEX invitations_pending ON invitations(trip_id,expires_at,id) WHERE used_by IS NULL AND revoked_at IS NULL;

-- Compare issue order with the member's last exit without relying on wall clocks.
CREATE SEQUENCE invitation_order AS bigint;
ALTER TABLE invitations ADD COLUMN issue_order bigint NOT NULL DEFAULT nextval('invitation_order');
ALTER TABLE memberships ADD COLUMN rejoin_after bigint NOT NULL DEFAULT 0 CHECK (rejoin_after >= 0);

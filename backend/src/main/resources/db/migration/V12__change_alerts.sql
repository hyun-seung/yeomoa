-- Existing activity is still readable, but installation must not flood people's inboxes.
ALTER TABLE memberships ADD COLUMN read_through bigint NOT NULL DEFAULT 0 CHECK (read_through >= 0);
UPDATE memberships m SET read_through=h.latest
FROM (SELECT trip_id,max(id) AS latest FROM trip_history GROUP BY trip_id) h
WHERE m.trip_id=h.trip_id;

ALTER TABLE trip_history
    ADD COLUMN member_id text,
    ADD FOREIGN KEY (trip_id,member_id) REFERENCES memberships(trip_id,user_id) ON DELETE SET NULL (member_id),
    DROP CONSTRAINT trip_history_event_code_check,
    DROP CONSTRAINT trip_history_check,
    ADD CONSTRAINT history_subject CHECK (
        (event_code IN ('reservation.created','reservation.updated','reservation.cancelled')
            AND reservation_id IS NOT NULL AND entry_id IS NULL AND day IS NULL AND member_id IS NULL)
        OR (event_code IN ('itinerary.created','itinerary.updated','itinerary.moved','itinerary.deleted')
            AND entry_id IS NOT NULL AND reservation_id IS NULL AND day IS NULL AND member_id IS NULL)
        OR (event_code='itinerary.reordered' AND reservation_id IS NULL AND entry_id IS NULL
            AND day IS NOT NULL AND day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND member_id IS NULL)
        OR (event_code IN ('member.joined','member.left','member.removed','member.editor','member.viewer','member.admin')
            AND reservation_id IS NULL AND entry_id IS NULL AND day IS NULL
            AND cardinality(field_groups)=0)
    );

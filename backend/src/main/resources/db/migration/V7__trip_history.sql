-- No backfill: history begins with effective commands accepted by V7.
ALTER TABLE reservations ADD CONSTRAINT reservations_trip_id_id UNIQUE(trip_id,id);
ALTER TABLE itinerary_entries ADD CONSTRAINT itinerary_entries_trip_id_id UNIQUE(trip_id,id);
CREATE TABLE trip_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 trip_id text NOT NULL REFERENCES trips ON DELETE CASCADE,
 actor_id text REFERENCES users ON DELETE SET NULL,
 occurred_at bigint NOT NULL CHECK(occurred_at >= 0),
 event_code text NOT NULL CHECK(event_code IN ('reservation.created','reservation.updated','reservation.cancelled','itinerary.created','itinerary.updated','itinerary.moved','itinerary.deleted','itinerary.reordered')),
 reservation_id text, entry_id text, day text,
 field_groups text[] NOT NULL CHECK(field_groups <@ ARRAY['identity','booking_status','payment_status','booking_details','timing','cost','day','place','duration','order']::text[] AND cardinality(field_groups)<=10 AND array_position(field_groups,NULL) IS NULL),
 FOREIGN KEY(trip_id,reservation_id) REFERENCES reservations(trip_id,id),
 FOREIGN KEY(trip_id,entry_id) REFERENCES itinerary_entries(trip_id,id),
 CHECK((event_code LIKE 'reservation.%' AND reservation_id IS NOT NULL AND entry_id IS NULL AND day IS NULL)
    OR (event_code IN ('itinerary.created','itinerary.updated','itinerary.moved','itinerary.deleted') AND entry_id IS NOT NULL AND reservation_id IS NULL AND day IS NULL)
    OR (event_code='itinerary.reordered' AND reservation_id IS NULL AND entry_id IS NULL AND day IS NOT NULL AND day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
);
CREATE INDEX trip_history_page ON trip_history(trip_id,id DESC);

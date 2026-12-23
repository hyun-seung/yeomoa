-- A cancellation cutoff is independent of the stay, flight or activity itself.
ALTER TABLE reservations
    ADD COLUMN cancel_by_local text,
    ADD COLUMN cancel_by_zone text,
    ADD CONSTRAINT reservation_cancel_by_pair CHECK (
        (cancel_by_local IS NULL) = (cancel_by_zone IS NULL)
        AND cancel_by_local ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]$'
        AND length(cancel_by_zone) BETWEEN 1 AND 100
    );

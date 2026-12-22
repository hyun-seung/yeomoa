CREATE TABLE expense_versions (
    trip_id text PRIMARY KEY REFERENCES trips ON DELETE CASCADE,
    version bigint NOT NULL CHECK (version BETWEEN 1 AND 9007199254740991)
);

CREATE TABLE expenses (
    trip_id text NOT NULL REFERENCES trips ON DELETE CASCADE,
    id text NOT NULL,
    title text NOT NULL,
    spent_on text NOT NULL,
    category text NOT NULL CHECK (category IN ('food','stay','transport','activity','shopping','other')),
    payer_id text NOT NULL,
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 99999999999999),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (trip_id, id),
    FOREIGN KEY (trip_id, payer_id) REFERENCES memberships(trip_id, user_id)
);

CREATE TABLE expense_shares (
    trip_id text NOT NULL,
    expense_id text NOT NULL,
    user_id text NOT NULL,
    amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
    PRIMARY KEY (trip_id, expense_id, user_id),
    FOREIGN KEY (trip_id, expense_id) REFERENCES expenses(trip_id, id) ON DELETE CASCADE,
    FOREIGN KEY (trip_id, user_id) REFERENCES memberships(trip_id, user_id)
);

CREATE TABLE settlements (
    trip_id text NOT NULL REFERENCES trips ON DELETE CASCADE,
    id text NOT NULL,
    sender_id text NOT NULL,
    recipient_id text NOT NULL,
    recorded_by text NOT NULL,
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    amount_minor bigint NOT NULL CHECK (amount_minor > 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (trip_id, id),
    CHECK (sender_id <> recipient_id),
    FOREIGN KEY (trip_id, sender_id) REFERENCES memberships(trip_id, user_id),
    FOREIGN KEY (trip_id, recipient_id) REFERENCES memberships(trip_id, user_id),
    FOREIGN KEY (trip_id, recorded_by) REFERENCES memberships(trip_id, user_id)
);

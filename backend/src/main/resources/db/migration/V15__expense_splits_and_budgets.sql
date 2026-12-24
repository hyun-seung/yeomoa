ALTER TABLE expenses ADD COLUMN split_mode text NOT NULL DEFAULT 'equal'
    CHECK (split_mode IN ('equal','weighted','exact'));
ALTER TABLE expense_shares ADD COLUMN weight integer CHECK (weight BETWEEN 1 AND 9999);

CREATE TABLE trip_budgets (
    trip_id text NOT NULL REFERENCES trips ON DELETE CASCADE,
    currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 99999999999999),
    PRIMARY KEY (trip_id, currency)
);

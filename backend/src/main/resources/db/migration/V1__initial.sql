CREATE TABLE users (
 id text PRIMARY KEY, username text UNIQUE NOT NULL CHECK(username=lower(username)),
 display_name text NOT NULL, credential text NOT NULL
);
CREATE TABLE sessions (
 token_hash text PRIMARY KEY, user_id text REFERENCES users ON DELETE CASCADE,
 csrf text NOT NULL, expires_at bigint NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE trips (
 id text PRIMARY KEY, name text NOT NULL, destination text NOT NULL,
 start_date text, end_date text, version bigint NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 9007199254740991), created_at bigint NOT NULL,
 CHECK((start_date IS NULL AND end_date IS NULL) OR (start_date IS NOT NULL AND end_date IS NOT NULL AND start_date<=end_date))
);
CREATE TABLE memberships (
 trip_id text REFERENCES trips ON DELETE CASCADE, user_id text REFERENCES users ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('admin','editor','viewer')), PRIMARY KEY(trip_id,user_id)
);
CREATE INDEX memberships_user ON memberships(user_id);
CREATE TABLE tasks (
 id text PRIMARY KEY, trip_id text NOT NULL REFERENCES trips ON DELETE CASCADE,
 creator_id text NOT NULL REFERENCES users, name text NOT NULL,
 status text NOT NULL CHECK(status IN ('todo','progress','done','na')), due_date text,
 assignee_id text, scope text NOT NULL CHECK(scope IN ('shared','private')),
 version bigint NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 9007199254740991),
 deleted boolean NOT NULL DEFAULT false, created_at bigint NOT NULL,
 FOREIGN KEY(trip_id,assignee_id) REFERENCES memberships(trip_id,user_id)
);
CREATE INDEX tasks_trip ON tasks(trip_id,deleted,created_at,id);
CREATE TABLE invitations (
 token_hash text PRIMARY KEY, trip_id text NOT NULL REFERENCES trips ON DELETE CASCADE,
 creator_id text NOT NULL REFERENCES users, role text NOT NULL CHECK(role IN ('editor','viewer')),
 expires_at bigint NOT NULL, used_by text REFERENCES users
);
CREATE TABLE idempotency (
 actor_id text REFERENCES users ON DELETE CASCADE, key text NOT NULL,
 fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'), status integer NOT NULL,
 response_text text NOT NULL, resource_type text NOT NULL, resource_id text NOT NULL,
 PRIMARY KEY(actor_id,key)
);
CREATE INDEX receipts_resource ON idempotency(resource_type,resource_id);
CREATE TABLE reservations (
 id text PRIMARY KEY, trip_id text NOT NULL REFERENCES trips ON DELETE CASCADE,
 title text NOT NULL, type text NOT NULL CHECK(type IN ('flight','stay','transport','tour','other')),
 booking_status text NOT NULL CHECK(booking_status IN ('pending','confirmed','cancelled')),
 payment_status text NOT NULL CHECK(payment_status IN ('unpaid','paid','on-arrival','refunded')),
 provider text, confirmation_number text, start_local text, start_zone text, end_local text, end_zone text,
 amount text, currency text,
 version bigint NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 9007199254740991), created_at bigint NOT NULL,
 CHECK((start_local IS NULL)=(start_zone IS NULL)), CHECK((end_local IS NULL)=(end_zone IS NULL)),
 CHECK((amount IS NULL)=(currency IS NULL)),
 CHECK(amount IS NULL OR (length(amount)<=60 AND amount ~ '^(0|[1-9][0-9]*)(\.[0-9]+)?$')),
 CHECK(currency IS NULL OR currency ~ '^[A-Z]{3}$')
);
CREATE INDEX reservations_trip ON reservations(trip_id,created_at,id);
CREATE TABLE attachments (
 id text PRIMARY KEY, reservation_id text NOT NULL REFERENCES reservations ON DELETE CASCADE,
 name text, mime text, size bigint, storage_key text UNIQUE, sha256 text,
 version bigint NOT NULL DEFAULT 1 CHECK(version BETWEEN 1 AND 9007199254740991), created_at bigint NOT NULL,
 state text NOT NULL CHECK(state IN ('ready','deleted')),
 CHECK((state='ready' AND name IS NOT NULL AND length(name)>0 AND mime IN ('image/jpeg','image/png','image/webp','application/pdf')
 AND size BETWEEN 1 AND 20000000 AND storage_key ~ '^[0-9a-f]{64}$' AND sha256 ~ '^[0-9a-f]{64}$')
 OR (state='deleted' AND name IS NULL AND mime IS NULL AND size IS NULL AND storage_key IS NULL AND sha256 IS NULL))
);
CREATE INDEX attachments_reservation ON attachments(reservation_id,state,created_at,id);
CREATE TABLE storage_usage (id integer PRIMARY KEY CHECK(id=1), active_bytes bigint NOT NULL CHECK(active_bytes>=0));
INSERT INTO storage_usage VALUES(1,0);
CREATE TABLE file_garbage (storage_key text PRIMARY KEY CHECK(storage_key ~ '^[0-9a-f]{64}$'), created_at bigint NOT NULL);
CREATE TABLE import_runs (digest text PRIMARY KEY, version integer NOT NULL, phase text NOT NULL, counts_text text NOT NULL);

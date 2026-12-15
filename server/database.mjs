import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, chmodSync} from 'node:fs';
import {dirname} from 'node:path';

export function openDatabase(filename) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), {recursive: true, mode: 0o700});
  const db = new DatabaseSync(filename);
  if (filename !== ':memory:') chmodSync(filename, 0o600);
  db.exec(`PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, displayName TEXT NOT NULL,
      salt TEXT NOT NULL, passwordHash TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      tokenHash TEXT PRIMARY KEY, userId TEXT REFERENCES users(id) ON DELETE CASCADE,
      csrf TEXT NOT NULL, expiresAt INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS trips (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, destination TEXT NOT NULL,
      startDate TEXT, endDate TEXT, version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
      createdAt INTEGER NOT NULL,
      CHECK ((startDate IS NULL AND endDate IS NULL) OR (startDate IS NOT NULL AND endDate IS NOT NULL AND startDate <= endDate))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS memberships (
      tripId TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('admin','editor','viewer')), PRIMARY KEY(tripId,userId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, tripId TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      creatorId TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('todo','progress','done','na')), dueDate TEXT,
      assigneeId TEXT, scope TEXT NOT NULL CHECK(scope IN ('shared','private')),
      version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0), deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
      createdAt INTEGER NOT NULL,
      FOREIGN KEY (tripId,assigneeId) REFERENCES memberships(tripId,userId)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS tasks_trip ON tasks(tripId,deleted);
    CREATE INDEX IF NOT EXISTS memberships_user ON memberships(userId);
    CREATE TABLE IF NOT EXISTS invitations (
      tokenHash TEXT PRIMARY KEY, tripId TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      creatorId TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL CHECK(role IN ('editor','viewer')),
      expiresAt INTEGER NOT NULL, usedBy TEXT REFERENCES users(id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS idempotency (
      actorId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL,
      fingerprint TEXT NOT NULL, status INTEGER NOT NULL, response TEXT NOT NULL,
      resourceType TEXT NOT NULL, resourceId TEXT NOT NULL, PRIMARY KEY(actorId,key)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS reservations (
      id TEXT PRIMARY KEY, tripId TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      title TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('flight','stay','transport','tour','other')),
      bookingStatus TEXT NOT NULL CHECK(bookingStatus IN ('pending','confirmed','cancelled')),
      paymentStatus TEXT NOT NULL CHECK(paymentStatus IN ('unpaid','paid','on-arrival','refunded')),
      provider TEXT, confirmationNumber TEXT, startLocal TEXT, startZone TEXT, endLocal TEXT, endZone TEXT,
      amount TEXT, currency TEXT, version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0), createdAt INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS reservations_trip ON reservations(tripId);
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY, reservationId TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
      name TEXT, mime TEXT, size INTEGER, bytes BLOB,
      version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0), createdAt INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
      CHECK ((deleted=0 AND name IS NOT NULL AND mime IS NOT NULL AND size > 0 AND length(bytes)=size)
        OR (deleted=1 AND name IS NULL AND mime IS NULL AND size IS NULL AND bytes IS NULL))
    ) STRICT;
    CREATE INDEX IF NOT EXISTS attachments_reservation ON attachments(reservationId,deleted);
    PRAGMA user_version = 2;
    COMMIT;
  `);
  return db;
}

// DatabaseSync keeps these short transactions free of awaits; the write and replay record commit together.
export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

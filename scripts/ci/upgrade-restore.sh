# Sourced only by verify.sh --upgrade with its invocation-owned PostgreSQL and work dir.
[[ ${name:-} == yeomoa-spring-*-test && ${db:-} == "$name-db" && -d ${work:-} ]] || {
  echo 'Dedicated synthetic rehearsal target required' >&2
  exit 1
}

mkdir -p "$work/archive/objects" "$work/restored"
original_key=$(printf 'a%.0s' {1..64})
cp "$work/fixtures/예약 확인.pdf" "$work/archive/objects/$original_key"
docker exec "$db" pg_dump -h /var/run/postgresql -U yeomoa -d yeomoa_test \
  --format=custom --schema=rehearsal_v7 --schema=rehearsal_v16 -f /tmp/rehearsal.dump
docker cp "$db:/tmp/rehearsal.dump" "$work/archive/database.dump" >/dev/null
tar -czf "$work/rehearsal.tar.gz" -C "$work/archive" .
tar -xzf "$work/rehearsal.tar.gz" -C "$work/restored"
docker exec "$db" createdb -h /var/run/postgresql -U yeomoa yeomoa_restore_test
docker exec -i "$db" pg_restore -h /var/run/postgresql -U yeomoa -d yeomoa_restore_test \
  --exit-on-error --single-transaction --no-owner < "$work/restored/database.dump"

# Compare every table's complete data and sequence state, including Flyway history.
# The sorted JSON includes nullable fields and array values without depending on row order.
cat > "$work/fingerprint.sql" <<'SQL'
CREATE TEMP TABLE rehearsal_fingerprints (object_name text, fingerprint text);
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT schemaname,tablename FROM pg_tables
      WHERE schemaname IN ('rehearsal_v7','rehearsal_v16') LOOP
    EXECUTE format(
      'INSERT INTO rehearsal_fingerprints SELECT %L,md5(coalesce(string_agg(to_jsonb(t)::text,E''\n'' ORDER BY to_jsonb(t)::text),'''')) FROM %I.%I t',
      item.schemaname || '.' || item.tablename,item.schemaname,item.tablename);
  END LOOP;
END $$;
SELECT object_name,fingerprint FROM rehearsal_fingerprints ORDER BY object_name;
SELECT schemaname,sequencename,last_value FROM pg_sequences
  WHERE schemaname IN ('rehearsal_v7','rehearsal_v16') ORDER BY schemaname,sequencename;
SQL
for database in yeomoa_test yeomoa_restore_test; do
  docker exec -i "$db" psql -X -qAt -v ON_ERROR_STOP=1 -h /var/run/postgresql \
    -U yeomoa -d "$database" < "$work/fingerprint.sql" > "$work/$database.rows"
done
diff -u "$work/yeomoa_test.rows" "$work/yeomoa_restore_test.rows"

# Match restored original bytes to each schema's actual attachment metadata.
for schema in rehearsal_v7 rehearsal_v16; do
  docker exec "$db" psql -X -qAt -v ON_ERROR_STOP=1 -h /var/run/postgresql \
    -U yeomoa -d yeomoa_restore_test -c \
    "SELECT sha256,size FROM $schema.attachments WHERE id='file'" > "$work/$schema.file"
  node --input-type=module - "$work/restored/objects/$original_key" "$work/$schema.file" <<'NODE'
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const [file, manifest] = process.argv.slice(2);
const [hash, size] = readFileSync(manifest, 'utf8').trim().split('|');
const bytes = readFileSync(file);
assert.equal(bytes.length, Number(size));
assert.equal(createHash('sha256').update(bytes).digest('hex'), hash);
NODE
done
echo 'PASS V7 and V16 archive restore, complete row/sequence fingerprints and PDF bytes'

# Start the actual packaged app on each restored schema. No host port is published.
# The synthetic session is created after the preservation comparison above.
synthetic_token=$(printf 'a%.0s' {1..43})
synthetic_hash=$(node -e 'console.log(require("node:crypto").createHash("sha256").update("a".repeat(43)).digest("hex"))')
for schema in rehearsal_v7 rehearsal_v16; do
  storage_root="/restored-$schema"
  storage_namespace="$name-$schema"
  docker exec "$runner" sh -c 'umask 077; mkdir -p "$1/objects"; printf %s "$2" > "$1/owner"' sh "$storage_root" "$storage_namespace"
  docker cp "$work/restored/objects/$original_key" "$runner:$storage_root/objects/$original_key" >/dev/null
  docker exec "$db" psql -X -q -v ON_ERROR_STOP=1 -h /var/run/postgresql -U yeomoa \
    -d yeomoa_restore_test -c "UPDATE $schema.sessions SET token_hash='$synthetic_hash'"
  docker exec -d -e YEOMOA_JDBC_URL="jdbc:postgresql://$db:5432/yeomoa_restore_test?currentSchema=$schema" \
    -e YEOMOA_STORAGE_ROOT="$storage_root" -e YEOMOA_NAMESPACE="$storage_namespace" \
    -e YEOMOA_STORAGE_MIN_FREE_BYTES=0 "$runner" sh -c \
    'echo $$ > /tmp/rehearsal-app.pid; exec java -jar /work/backend/target/yeomoa-0.1.0.jar > /tmp/rehearsal-app.log 2>&1'
  ready=0
  for attempt in {1..45}; do
    if docker exec "$runner" curl -fs --max-time 2 http://127.0.0.1:8080/api/session >/dev/null; then
      ready=1
      break
    fi
    sleep 1
  done
  if (( ! ready )); then
    docker exec "$runner" tail -60 /tmp/rehearsal-app.log
    exit 1
  fi
  docker exec "$runner" curl -fsS --max-time 5 --cookie "yeomoa_session=$synthetic_token" \
    http://127.0.0.1:8080/api/trips/trip/reservations/booking/attachments/file/content \
    -o /tmp/rehearsal-downloaded.pdf
  docker cp "$runner:/tmp/rehearsal-downloaded.pdf" "$work/downloaded-$schema.pdf" >/dev/null
  cmp "$work/fixtures/예약 확인.pdf" "$work/downloaded-$schema.pdf"
  version=$(docker exec "$db" psql -X -qAt -h /var/run/postgresql -U yeomoa -d yeomoa_restore_test \
    -c "SELECT count(*) FROM $schema.flyway_schema_history WHERE success AND version IS NOT NULL")
  [[ $version == 16 ]]
  docker exec "$runner" sh -c 'kill -TERM "$(cat /tmp/rehearsal-app.pid)"; for attempt in $(seq 1 15); do kill -0 "$(cat /tmp/rehearsal-app.pid)" 2>/dev/null || exit 0; sleep 1; done; exit 1'
  echo "PASS restored $schema startup, latest migrations, storage audit and authenticated PDF download"
done

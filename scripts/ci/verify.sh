#!/usr/bin/env bash
# All databases and uploads belong to this invocation. Never reuse compose.env.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
work=$(mktemp -d "${TMPDIR:-/tmp}/yeomoa-ci.XXXXXXXX")
name=yeomoa-spring-$(openssl rand -hex 8)-test
db=$name-db
app=$name-app
runner=$name-runner
cleanup() {
  docker rm -fv "$runner" "$app" "$db" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  docker image rm "$name:local" >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
# Use the same pinned images as the production build, with a fresh database.
postgres=$(awk '$1 == "image:" && /library\/postgres:/ {print $2}' compose.yaml)
maven=$(awk '$1 == "FROM" && /library\/maven:/ {print $2}' Dockerfile)
password=$(openssl rand -hex 24)
printf 'POSTGRES_USER=yeomoa\nPOSTGRES_PASSWORD=%s\nPOSTGRES_DB=yeomoa_test\n' "$password" > "$work/db.env"
printf 'YEOMOA_DB_USER=yeomoa\nYEOMOA_DB_PASSWORD=%s\nYEOMOA_NAMESPACE=%s\nYEOMOA_STORAGE_ROOT=/data\n' "$password" "$name" > "$work/app.env"
unset password
docker network create "$name" >/dev/null
docker run -d --name "$db" --network "$name" --env-file "$work/db.env" \
  --tmpfs /var/lib/postgresql:rw,size=1g "$postgres" >/dev/null
for i in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U yeomoa -d yeomoa_test >/dev/null; then break; fi
  sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U yeomoa -d yeomoa_test
docker exec "$db" createdb -h /var/run/postgresql -U yeomoa yeomoa_browser

if [[ ${1:-} != --browser-only ]]; then
  node scripts/ci/fixture-gen.mjs "$work"
  node scripts/ci/legacy-gen.mjs "$work"
  node scripts/export-legacy.mjs --source "$work/legacy/source.sqlite" --output "$work/legacy/export"
  docker run --rm --name "$runner" --network "$name" --env-file "$work/app.env" \
    -e YEOMOA_JDBC_URL="jdbc:postgresql://$db:5432/yeomoa_test" \
    --tmpfs /data:rw,mode=700 --workdir /work/backend \
    -v "$PWD/backend/pom.xml:/work/backend/pom.xml:ro" -v "$PWD/backend/src:/work/backend/src:ro" \
    -v "$PWD/public:/work/public:ro" -v "$PWD/assets/brand/yeomoa-icon.png:/work/assets/brand/yeomoa-icon.png:ro" \
    -v "$work/fixtures:/fixtures:ro" -v "$work/extra-fixtures:/extra-fixtures:ro" -v "$work/legacy:/legacy:ro" \
    "$maven" mvn -B -ntp -DfailIfNoTests=true verify
fi

docker build -t "$name:local" .
docker run -d --name "$app" --network "$name" --env-file "$work/app.env" \
  -e YEOMOA_JDBC_URL="jdbc:postgresql://$db:5432/yeomoa_browser" \
  -e YEOMOA_STORAGE_MIN_FREE_BYTES=0 -p 127.0.0.1::8080 \
  --tmpfs /data:rw,uid=10001,gid=10001,mode=700 "$name:local" >/dev/null
base="http://$(docker port "$app" 8080/tcp)"
for i in {1..60}; do
  if curl -fs --max-time 2 "$base/api/session" >/dev/null; then break; fi
  sleep 1
done
curl -fsS --max-time 5 "$base/api/session" >/dev/null
YEOMOA_TEST_URL="$base" ./node_modules/.bin/playwright test

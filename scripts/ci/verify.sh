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
gateway=$name-gateway
bases=()
cleanup() {
  local result=$? cleanup_result=0
  # A busy shared Docker daemon must not hold an otherwise finished run open.
  node --input-type=module -e '
    import {spawnSync} from "node:child_process";
    import {createServer} from "node:net";
    import {setTimeout as pause} from "node:timers/promises";
    const [runner,app,db,gateway,name,...bases] = process.argv.slice(1);
    const docker=(...args)=>spawnSync("docker",args,{timeout:15000,killSignal:"SIGKILL",encoding:"utf8"});
    // Some resources may not have been created. Verify the final state even after an error.
    docker("rm","-fv",gateway,runner,app,db);
    docker("network","rm",name);
    docker("image","rm",name+":local");
    function pending(resource) {
      console.error("Could not confirm cleanup:",name,resource);
      process.exitCode=1;
    }
    for (const [kind,...filters] of [
      ["container","-a","--filter","name="+name],
      ["network","--filter","name="+name],
      ["image","--filter","reference="+name+":local"]
    ]) {
      const check=docker(kind,"ls","-q",...filters);
      if(check.status!==0 || check.stdout.trim())pending(kind);
    }
    for(const base of new Set(bases.filter(Boolean))) {
      const port=Number(new URL(base).port);
      const available=()=>new Promise(resolve=>{
        const probe=createServer(socket=>socket.destroy());
        probe.once("error",()=>resolve(false));
        probe.listen(port,"127.0.0.1",()=>probe.close(()=>resolve(true)));
      });
      for(let attempt=0; !(await available()); attempt++){
        if(attempt===10){pending("loopback port "+port);break;}
        await pause(200);
      }
    }
  ' "$runner" "$app" "$db" "$gateway" "$name" "${bases[@]:-}" || cleanup_result=1
  rm -rf -- "$work" || cleanup_result=1
  if (( result != 0 )); then exit "$result"; fi
  exit "$cleanup_result"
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

gateway_mode=0
app_network=(-p 127.0.0.1::8080)
if [[ ${1:-} == --gateway ]]; then
  source scripts/ci/gateway.sh
  gateway_mode=1
  app_network=(--network-alias app)
elif [[ ${1:-} != --browser-only ]]; then
  node scripts/ci/fixture-gen.mjs "$work"
  node scripts/ci/legacy-gen.mjs "$work"
  node scripts/export-legacy.mjs --source "$work/legacy/source.sqlite" --output "$work/legacy/export"
  # Copy exact synthetic inputs instead of host bind mounts. Docker Desktop can
  # leave containers in Created while resolving macOS temporary-directory mounts.
  docker run -d --name "$runner" --network "$name" --env-file "$work/app.env" \
    -e YEOMOA_JDBC_URL="jdbc:postgresql://$db:5432/yeomoa_test" \
    --tmpfs /data:rw,mode=700 --workdir /work/backend \
    "$maven" sleep infinity >/dev/null
  docker exec "$runner" mkdir -p /work/backend /work/assets/brand
  docker cp backend/pom.xml "$runner:/work/backend/pom.xml"
  docker cp backend/src "$runner:/work/backend/src"
  docker cp public "$runner:/work/public"
  docker cp assets/brand/yeomoa-icon.png "$runner:/work/assets/brand/yeomoa-icon.png"
  docker cp "$work/fixtures" "$runner:/fixtures"
  docker cp "$work/extra-fixtures" "$runner:/extra-fixtures"
  docker cp "$work/legacy" "$runner:/legacy"
  if [[ ${1:-} == --upgrade ]]; then
    docker exec -e YEOMOA_REHEARSAL_EXPORT=1 "$runner" mvn -B -ntp -DfailIfNoTests=true -Dtest=ReleaseUpgradeTest verify
    source scripts/ci/upgrade-restore.sh
    exit 0
  fi
  docker exec -e YEOMOA_REHEARSAL_EXPORT=1 "$runner" mvn -B -ntp -DfailIfNoTests=true verify
  source scripts/ci/upgrade-restore.sh
fi

docker build -t "$name:local" .
# Isolate accounts and the per-IP sign-up budget for each browser project.
for project in desktop mobile; do
  database="yeomoa_browser_$project"
  docker exec "$db" createdb -h /var/run/postgresql -U yeomoa "$database"
  docker run -d --name "$app" --network "$name" --env-file "$work/app.env" \
    -e YEOMOA_JDBC_URL="jdbc:postgresql://$db:5432/$database" \
    -e YEOMOA_STORAGE_MIN_FREE_BYTES=0 "${app_network[@]}" \
    --tmpfs /data:rw,uid=10001,gid=10001,mode=700 "$name:local" >/dev/null
  if (( gateway_mode )); then
    start_gateway
    health=(-k "$base/yeomoa/api/session")
  else
    base="http://$(docker port "$app" 8080/tcp)"
    bases+=("$base")
    health=("$base/api/session")
  fi
  echo "Testing $project on $base ($name)"
  for i in {1..60}; do
    if curl -fs --max-time 2 "${health[@]}" >/dev/null; then break; fi
    sleep 1
  done
  curl -fsS --max-time 5 "${health[@]}" >/dev/null
  YEOMOA_TEST_GATEWAY="$gateway_mode" YEOMOA_TEST_URL="$base" ./node_modules/.bin/playwright test --project="$project"
  if (( gateway_mode )); then docker rm -fv "$gateway" >/dev/null; fi
  docker rm -fv "$app" >/dev/null
done

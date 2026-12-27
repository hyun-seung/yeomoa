# Sourced by verify.sh. Only the stand-in for Tailscale Serve listens on the host.
start_gateway() {
  local host dir="$work/tls"
  local image=nginx@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
  mkdir -p "$dir"
  openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=127.0.0.1 \
    -keyout "$dir/key" -out "$dir/cert" 2>"$dir/openssl.log"

  # Reserve the random port before rendering the exact Host and Origin checks.
  docker run -d --name "$gateway" --network "$name" -p 127.0.0.1::8443 \
    --read-only --cap-drop ALL --user 101:101 --tmpfs /tmp:rw,mode=1777 \
    --entrypoint sleep "$image" 900 >/dev/null
  host=$(docker port "$gateway" 8443/tcp)
  [[ "$host" =~ ^127\.0\.0\.1:[0-9]+$ ]] || return 1
  base="https://$host"
  bases+=("$base")
  awk -v host="$host" '{
    gsub(/__HOST__/,host)
    gsub(/__LOGIN__/,"qa@example.invalid")
    print
    if ($0 == "http {") print "    include /tmp/serve.conf;"
  }' scripts/mac-mini/gateway.conf.in > "$dir/gateway.conf"
  cat > "$dir/serve.conf" <<'NGINX'
server {
    listen 8443 ssl;
    ssl_certificate /tmp/cert;
    ssl_certificate_key /tmp/key;
    client_max_body_size 20000000;
    location / {
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Tailscale-User-Login qa@example.invalid;
        proxy_set_header Connection "";
        proxy_request_buffering off;
        proxy_pass http://127.0.0.1:8080;
    }
}
NGINX
  COPYFILE_DISABLE=1 tar -C "$dir" -cf - cert key gateway.conf serve.conf |
    docker exec -i "$gateway" tar -C /tmp -xf -
  docker exec "$gateway" nginx -e stderr -t -c /tmp/gateway.conf
  docker exec -d "$gateway" nginx -e stderr -c /tmp/gateway.conf -g 'daemon off;'
}

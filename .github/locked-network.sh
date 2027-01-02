#!/bin/bash
# With docker-compose.locked.yml, the computer may only get out through the server, and only to allowed sites.
set -euo pipefail
compose() { docker compose -f docker-compose.yml -f docker-compose.locked.yml "$@"; }
# What a bot's shell would get: the HTTP status, or 000 without a connection.
fetch() {
  compose exec -T -u agent computer curl -s -o /dev/null -m 20 -w '%{http_code} %{http_connect}' "$@" || true
}
expect() {
  echo "$1: $3"
  [[ "$3" == $2 ]] || { echo "Expected $2"; exit 1; }
}
api() { curl -sSf -b "$jar" -c "$jar" -H 'X-Muse: 1' -H 'Content-Type: application/json' "$@"; }

compose up -d --wait --wait-timeout 180
jar=$(mktemp)
api -d '{"password": "only for this test"}' http://localhost:8000/api/auth/setup >/dev/null

proxy=(-x http://server:8001)
expect "around the proxy" "000 *" "$(fetch --noproxy '*' https://example.com)"
expect "by address, around the proxy" "000 *" "$(fetch --noproxy '*' http://1.1.1.1)"
expect "through the proxy, no list" "200 200" "$(fetch "${proxy[@]}" https://example.com)"
expect "a private address" "* 403" "$(fetch "${proxy[@]}" https://192.168.0.1)"

api -X PATCH -d '{"sites": {"only": true, "hosts": ["example.com"]}}' http://localhost:8000/api/settings >/dev/null
expect "a listed site" "200 200" "$(fetch "${proxy[@]}" https://example.com)"
expect "an unlisted site" "* 403" "$(fetch "${proxy[@]}" https://example.org)"
expect "a model's address, as a bot" "* 403" "$(fetch "${proxy[@]}" https://api.anthropic.com)"

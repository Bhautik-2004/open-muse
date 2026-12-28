#!/bin/sh
set -eu

# First start: create the secret shared with the computer. Only root can read the file in either container.
if [ -z "${COMPUTER_TOKEN:-}" ]; then
  mkdir -p /bridge
  if [ ! -s /bridge/token ]; then
    (umask 077 && head -c 32 /dev/urandom | base64 | tr -d '\n=+/' > /bridge/token.new)
    mv /bridge/token.new /bridge/token
  fi
  COMPUTER_TOKEN=$(cat /bridge/token)
  export COMPUTER_TOKEN
fi

mkdir -p /data
chown -R muse:muse /data
export HOME=/home/muse
exec setpriv --reuid muse --regid muse --init-groups \
  uvicorn muse.main:app --host 0.0.0.0 --port 8000 --no-access-log --timeout-graceful-shutdown 5

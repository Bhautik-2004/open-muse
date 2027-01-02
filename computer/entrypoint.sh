#!/bin/bash
set -euo pipefail

if [ -z "${COMPUTER_TOKEN:-}" ]; then
  # The control plane writes this on first start; only root can read it here.
  until [ -s /bridge/token ]; do sleep 0.5; done
  COMPUTER_TOKEN=$(cat /bridge/token)
fi

install -d -o agent -g agent /workspace /workspace/downloads /home/agent /home/agent/.chromium
install -d -o engine -g engine -m 700 /home/engine
# Left over when the container restarts.
rm -f /tmp/.X0-lock /tmp/.X11-unix/X0 /home/agent/.chromium/Singleton*
install -d -m 1777 /tmp/.X11-unix

as_agent() { env -i PATH="$PATH" HOME=/home/agent USER=agent LANG=C.UTF-8 DISPLAY=:0 setpriv --reuid agent --regid agent --clear-groups "$@"; }
# On a closed network everything goes through the server; see host_container.py.
proxy=()
if [ -n "${MUSE_PROXY:-}" ]; then
  proxy=("--proxy-server=$MUSE_PROXY")
  MUSE_PROXY_PASSWORD=$(printf 'engine-proxy' | COMPUTER_TOKEN="$COMPUTER_TOKEN" python3 -c \
    'import hashlib,hmac,os,sys; print(hmac.new(os.environ["COMPUTER_TOKEN"].encode(), sys.stdin.buffer.read(), hashlib.sha256).hexdigest())')
  export MUSE_PROXY_PASSWORD
  engine_proxy=${MUSE_PROXY/:\/\//:\/\/engine:$MUSE_PROXY_PASSWORD@}
fi
keep() { while true; do as_agent "$@" >/dev/null 2>&1 || true; sleep 1; done; }

keep Xvfb :0 -screen 0 1280x800x24 -nolisten tcp &
until as_agent xhost +SI:localuser:engine >/dev/null 2>&1; do sleep 0.2; done
as_agent xsetroot -solid "#20242b" || true
keep openbox &
keep x11vnc -display :0 -localhost -forever -shared -nopw -noxdamage -quiet &
# The container is the sandbox boundary: Chromium's own needs privileges we don't grant.
keep chromium --no-sandbox --test-type --user-data-dir=/home/agent/.chromium --remote-debugging-port=9222 \
  --no-first-run --no-default-browser-check --hide-crash-restore-bubble --disable-dev-shm-usage --disable-gpu \
  --start-maximized --window-size=1280,800 "${proxy[@]}" about:blank &

# Published images leave Claude Code out; see the Dockerfile. Everything else works while it downloads.
if ! command -v claude >/dev/null; then
  (
    echo "Downloading Claude Code..."
    until env -u COMPUTER_TOKEN HTTPS_PROXY="${engine_proxy:-}" npm install -g --no-fund --no-audit --loglevel=error @anthropic-ai/claude-code; do
      echo "Claude Code did not download. Trying again in a minute."
      sleep 60
    done
    echo "Claude Code is ready."
  ) &
fi

export COMPUTER_TOKEN
cd /opt/computer
# The stock event loop: uvloop cannot start processes as another user.
exec /opt/venv/bin/uvicorn daemon:app --host 0.0.0.0 --port 7000 --loop asyncio --no-access-log --log-level warning

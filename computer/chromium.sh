#!/bin/bash
# Starts the bots' browser. openbox.xml makes it fill the screen; asking for a size here would also apply to pop-ups.
# Its own title bar is off, because minimizing it would leave an empty screen.
profile=$HOME/.chromium/Default
mkdir -p "$profile"
[ -s "$profile/Preferences" ] || echo '{}' >"$profile/Preferences"
if jq -c '.browser.custom_chrome_frame = false' "$profile/Preferences" >"$profile/.new" 2>/dev/null; then
  mv "$profile/.new" "$profile/Preferences"
fi
# Left behind when it was stopped hard, and then it would not start.
rm -f "$HOME"/.chromium/Singleton*
# The container is the sandbox boundary: Chromium's own needs privileges we don't grant.
exec chromium --no-sandbox --test-type --user-data-dir="$HOME/.chromium" --remote-debugging-port=9222 \
  --no-first-run --no-default-browser-check --hide-crash-restore-bubble --disable-dev-shm-usage --disable-gpu \
  "$@" about:blank

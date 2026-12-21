#!/bin/sh
set -eu
cd "$(dirname "$0")"
ROOT=$(pwd)
NODE="$ROOT/runtime/linux-x64/node"
APP="$ROOT/app/server.js"
export HOST=127.0.0.1
export PORT="${PORT:-8080}"
export DATA_DIR="$ROOT/data"
unset LISTEN_LAN || true
mkdir -p "$DATA_DIR"

if [ ! -x "$NODE" ]; then
  echo "This folder is missing runtime/linux-x64/node." >&2
  exit 1
fi

if ! "$NODE" -e "fetch('http://127.0.0.1:${PORT}/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
  "$NODE" --disable-warning=ExperimentalWarning "$APP" >>"$DATA_DIR/server.log" 2>&1 &
  i=0
  ok=0
  while [ "$i" -lt 40 ]; do
    if "$NODE" -e "fetch('http://127.0.0.1:${PORT}/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
      ok=1
      break
    fi
    i=$((i + 1))
    sleep 0.25
  done
  if [ "$ok" -ne 1 ]; then
    echo "The board did not start. See $DATA_DIR/server.log" >&2
    exit 1
  fi
fi

URL="http://127.0.0.1:${PORT}"
BROWSER=""
for candidate in google-chrome google-chrome-stable chromium chromium-browser microsoft-edge; do
  if command -v "$candidate" >/dev/null 2>&1; then
    BROWSER=$candidate
    break
  fi
done

if [ -n "$BROWSER" ]; then
  "$BROWSER" --user-data-dir="${HOME:-/tmp}/.oven-cure-board/station" --new-window "$URL/" >/dev/null 2>&1 &
  "$BROWSER" --user-data-dir="${HOME:-/tmp}/.oven-cure-board/board" --new-window --start-fullscreen "$URL/board" >/dev/null 2>&1 &
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$URL/" >/dev/null 2>&1 || true
  xdg-open "$URL/board" >/dev/null 2>&1 || true
fi

echo "Oven Cure Board is running on this computer only."
echo "  Station   $URL/"
echo "  TV board  $URL/board"
echo "Stop it with ./stop.sh"

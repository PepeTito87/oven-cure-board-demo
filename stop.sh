#!/bin/sh
set -eu
cd "$(dirname "$0")"
PIDFILE="$(pwd)/data/server.pid"
if [ ! -f "$PIDFILE" ]; then
  echo "Oven Cure Board is not running."
  exit 0
fi
PID=$(tr -d '[:space:]' < "$PIDFILE")
kill "$PID" 2>/dev/null || true
rm -f "$PIDFILE"
echo "Oven Cure Board stopped. The data folder was not deleted."

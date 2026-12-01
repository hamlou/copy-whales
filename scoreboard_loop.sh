#!/bin/bash
set -u
cd /root/memebot || exit 1
PY="python3"
[ -x /root/memebot/.venv/bin/python3 ] && PY="/root/memebot/.venv/bin/python3"

while true; do
  "$PY" /root/memebot/scoreboard.py /root/memebot/pump3/trades2.csv --min-coins 60 --out /root/memebot/scoreboard
  # Sleep until next 03:30 UTC
  now_sec=$(date -u +%s)
  target=$(date -u -d "03:30" +%s)
  if [ "$target" -le "$now_sec" ]; then
    target=$(date -u -d "tomorrow 03:30" +%s)
  fi
  sleep $((target - now_sec))
done

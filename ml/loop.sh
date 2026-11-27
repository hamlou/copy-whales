#!/bin/sh
# rerun graduation ML every hour on all recorded data
cd "$(dirname "$0")"
while true; do
  node gradml.js 15 >/dev/null 2>>err.log
  node gradml.js 30 >/dev/null 2>>err.log
  sleep 3600
done

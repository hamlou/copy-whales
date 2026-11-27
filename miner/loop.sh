#!/bin/sh
# rerun the pump.fun combo miner every 3 hours on all clean recorded data
cd "$(dirname "$0")"
while true; do node pumpminer.js >/dev/null 2>>perr.log; sleep 10800; done

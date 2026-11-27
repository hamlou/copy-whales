#!/bin/sh
# evolving researcher: every 2 hours, forward-test the library and evolve new rules
cd "$(dirname "$0")"
while true; do node pumpevo.js >/dev/null 2>>evoerr.log; sleep 7200; done

#!/bin/bash
# Task 5: Walk-forward research on S1 (53 days: 2026-10-07..2026-11-28)
# Split:
#   Train      = 2026-10-07 .. 2026-10-27
#   Validate   = 2026-10-28 .. 2026-11-10
#   Final Exam = 2026-11-11 .. 2026-11-28 (untouched until rule set is frozen)
#   S2 Out-of-Source = 2026-10-15 (pump3/rec_pd)
set -euo pipefail
cd /root/memebot

echo "=== 1) TRAIN (2026-10-07 .. 2026-10-27) ==="
REC=pump3/rec_ext FROM=2026-10-07 TO=2026-10-28 TAG=_s1_train \
  node --max-old-space-size=8000 miner/pumpevo.js

REC=pump3/rec_ext FROM=2026-10-07 TO=2026-10-28 TAG=_s1_train \
  node --max-old-space-size=8000 miner/pumpminer.js

echo "=== 2) VALIDATE (2026-10-28 .. 2026-11-10) & FINAL EXAM (2026-11-11 .. 2026-11-28) & S2 ==="
PY="python3"
[ -x /root/memebot/.venv/bin/python3 ] && PY="/root/memebot/.venv/bin/python3"
"$PY" ext/eval_frozen_rules.py \
  --lib miner/evo_library_s1_train.json \
  --rec pump3/rec_ext \
  --s2 pump3/rec_pd \
  --out ext/RESEARCH_REPORT.md

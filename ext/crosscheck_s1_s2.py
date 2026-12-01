#!/usr/bin/env python3
"""
Cross-check S1 (pump3/rec_ext) vs S2 (pump3/rec_pd) on 2026-10-15.
Reports landed curve trades/hour, distinct mints, creates, and % missed by wahazzin.
"""

import collections
import glob
import gzip
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REC_EXT = os.path.join(ROOT, "pump3", "rec_ext")
REC_PD = os.path.join(ROOT, "pump3", "rec_pd")
DAY = "2026-10-15"


def scan_dir(d):
    hourly = {}
    all_mints = set()
    total_trades = 0
    total_creates = 0
    for h in range(24):
        tag = f"{DAY}T{h:02d}"
        fp = os.path.join(d, f"{tag}.jsonl.gz")
        tr = 0
        cr = 0
        mints = set()
        if os.path.exists(fp):
            with gzip.open(fp, "rt", encoding="utf-8", errors="replace") as g:
                for line in g:
                    if not line.strip():
                        continue
                    try:
                        rec = json.loads(line)
                    except Exception:
                        continue
                    for ev in rec[2]:
                        if ev.get("k") == "t":
                            tr += 1
                            if ev.get("mint"):
                                mints.add(ev["mint"])
                        elif ev.get("k") == "c":
                            cr += 1
                            if ev.get("mint"):
                                mints.add(ev["mint"])
        hourly[tag] = {"trades": tr, "creates": cr, "mints": len(mints)}
        total_trades += tr
        total_creates += cr
        all_mints |= mints
    return hourly, total_trades, total_creates, len(all_mints)


def main():
    h1, t1, c1, m1 = scan_dir(REC_EXT)
    h2, t2, c2, m2 = scan_dir(REC_PD)

    print(f"=== CROSS-CHECK {DAY}: S1 (wahazzin rec_ext) vs S2 (pumpdata rec_pd) ===")
    print(f"Total landed curve trades : S1={t1:,} vs S2={t2:,} (coverage {(t1/t2*100) if t2 else 0:.2f}%, missed {(1-t1/t2)*100 if t2 else 0:.2f}%)")
    print(f"Total creates             : S1={c1:,} vs S2={c2:,} (coverage {(c1/c2*100) if c2 else 0:.2f}%, missed {(1-c1/c2)*100 if c2 else 0:.2f}%)")
    print(f"Distinct mints            : S1={m1:,} vs S2={m2:,} (coverage {(m1/m2*100) if m2 else 0:.2f}%)")
    print("")
    print("Hour            S1_tr    S2_tr   Cov% |  S1_cr  S2_cr   Cov%")
    for h in range(24):
        tag = f"{DAY}T{h:02d}"
        a, b = h1[tag], h2[tag]
        tcov = (a["trades"] / b["trades"] * 100) if b["trades"] else 0.0
        ccov = (a["creates"] / b["creates"] * 100) if b["creates"] else 0.0
        print(f"{tag}  {a['trades']:8,} {b['trades']:8,} {tcov:5.1f}% | {a['creates']:6,} {b['creates']:6,} {ccov:5.1f}%")

    cov = (t1 / t2 * 100) if t2 else 0.0
    if cov < 95.0:
        print(f"\n⚠️ FLAG: S1 coverage is {cov:.2f}% (<95%). S1 has recorder drop bias!")
        print("   Impact: volume/trade-count triggers, slot-0 bundle counts, and consistency resyncs may be understated in S1.")


if __name__ == "__main__":
    main()

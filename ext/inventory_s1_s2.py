#!/usr/bin/env python3
"""
Inventory S1 (pump3/rec_ext) and S2 (ext/pumpdata_20261015) and write ext/INVENTORY.md.
Usage:
  python3 ext/inventory_s1_s2.py
"""

import collections
import datetime as dt
import glob
import gzip
import json
import os
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REC_EXT = os.path.join(ROOT, "pump3", "rec_ext")
REC_EXT_AMM = os.path.join(ROOT, "pump3", "rec_ext_amm")
S2_DIR = os.path.join(ROOT, "ext", "pumpdata_20261015")
OUT_MD = os.path.join(ROOT, "ext", "INVENTORY.md")


def check_wahazzin_online():
    url = "https://api.github.com/repos/wahazzin/memecoin-trader/releases?per_page=5"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "memebot-inventory"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return f"ONLINE ({len(data)} releases in page 1)"
    except Exception as e:
        return f"UNREACHABLE ({e})"


def inventory_s1():
    done_path = os.path.join(REC_EXT, "_done.txt")
    done_hours = set()
    if os.path.exists(done_path):
        with open(done_path, "r", encoding="utf-8") as f:
            done_hours = set(f.read().split())

    gz_files = sorted(glob.glob(os.path.join(REC_EXT, "*.jsonl.gz")))
    amm_files = sorted(glob.glob(os.path.join(REC_EXT_AMM, "*.jsonl.gz")))

    hours_present = []
    per_day = collections.defaultdict(lambda: {"hours": 0, "trades": 0, "creates": 0, "mints": set()})
    total_trades = 0
    total_creates = 0
    all_mints = set()

    for fp in gz_files:
        h = os.path.basename(fp).replace(".jsonl.gz", "")
        hours_present.append(h)
        day = h[:10]
        per_day[day]["hours"] += 1
        try:
            with gzip.open(fp, "rt", encoding="utf-8", errors="replace") as g:
                for line in g:
                    if not line.strip():
                        continue
                    try:
                        rec = json.loads(line)
                    except Exception:
                        continue
                    for ev in rec[2]:
                        k = ev.get("k")
                        if k == "c":
                            per_day[day]["creates"] += 1
                            total_creates += 1
                            if ev.get("mint"):
                                per_day[day]["mints"].add(ev["mint"])
                                all_mints.add(ev["mint"])
                        elif k == "t":
                            per_day[day]["trades"] += 1
                            total_trades += 1
                            if ev.get("mint"):
                                per_day[day]["mints"].add(ev["mint"])
                                all_mints.add(ev["mint"])
        except Exception as e:
            print(f"warn: failed reading {fp}: {e}")

    missing_hours = []
    if hours_present:
        start_h = dt.datetime.strptime(hours_present[0], "%Y-%m-%dT%H")
        end_h = dt.datetime.strptime(hours_present[-1], "%Y-%m-%dT%H")
        present_set = set(hours_present)
        cur = start_h
        while cur <= end_h:
            hs = cur.strftime("%Y-%m-%dT%H")
            if hs not in present_set:
                missing_hours.append(hs)
            cur += dt.timedelta(hours=1)

    amm_rows = 0
    for fp in amm_files:
        try:
            with gzip.open(fp, "rt", encoding="utf-8", errors="replace") as g:
                for line in g:
                    if line.strip():
                        amm_rows += 1
        except Exception:
            pass

    return {
        "done_count": len(done_hours),
        "hours_count": len(hours_present),
        "date_range": f"{hours_present[0]} .. {hours_present[-1]}" if hours_present else "none",
        "missing_hours": missing_hours,
        "total_trades": total_trades,
        "total_creates": total_creates,
        "distinct_mints": len(all_mints),
        "amm_files": len(amm_files),
        "amm_rows": amm_rows,
        "per_day": per_day,
        "repo_status": check_wahazzin_online(),
    }


def inventory_s2():
    data_glob = os.path.join(S2_DIR, "data", "*.parquet")
    launches_glob = os.path.join(S2_DIR, "launches", "*.parquet")
    if not glob.glob(data_glob):
        return {"present": False}

    import duckdb
    con = duckdb.connect()
    stats = con.execute(f"""
        SELECT
            MIN(ts) AS min_ts,
            MAX(ts) AS max_ts,
            COUNT(*) AS total_rows,
            SUM(CASE WHEN NOT failed THEN 1 ELSE 0 END) AS landed_rows,
            SUM(CASE WHEN failed THEN 1 ELSE 0 END) AS failed_rows,
            COUNT(DISTINCT mint) AS distinct_mints,
            SUM(CASE WHEN venue='curve' THEN 1 ELSE 0 END) AS curve_rows,
            SUM(CASE WHEN venue='pumpswap' THEN 1 ELSE 0 END) AS pumpswap_rows
        FROM '{data_glob}'
    """).fetchone()

    creates_cnt = 0
    if glob.glob(launches_glob):
        creates_cnt = con.execute(f"SELECT COUNT(DISTINCT mint) FROM '{launches_glob}'").fetchone()[0]

    hours = con.execute(f"""
        SELECT COUNT(DISTINCT strftime(to_timestamp(ts), '%Y-%m-%dT%H'))
        FROM '{data_glob}'
    """).fetchone()[0]

    return {
        "present": True,
        "min_ts": stats[0],
        "max_ts": stats[1],
        "total_rows": stats[2],
        "landed_rows": stats[3],
        "failed_rows": stats[4],
        "distinct_mints": stats[5],
        "curve_rows": stats[6],
        "pumpswap_rows": stats[7],
        "creates": creates_cnt,
        "hours": hours,
    }


def main():
    s1 = inventory_s1()
    s2 = inventory_s2()
    now_str = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    lines = [
        f"# MEMEBOT — Data Inventory ({now_str})",
        "",
        "## S1 — Wahazzin Public Recorder (`pump3/rec_ext`)",
        f"- **Repo status**: {s1['repo_status']}",
        f"- **`_done.txt` entries**: {s1['done_count']} | **`.jsonl.gz` hours**: {s1['hours_count']}",
        f"- **Date range**: {s1['date_range']}",
        f"- **Missing hours**: {len(s1['missing_hours'])}" + (f" ({', '.join(s1['missing_hours'][:20])}{'...' if len(s1['missing_hours']) > 20 else ''})" if s1["missing_hours"] else ""),
        f"- **Curve trades**: {s1['total_trades']:,} | **Creates**: {s1['total_creates']:,} | **Distinct mints**: {s1['distinct_mints']:,}",
        f"- **PumpSwap AMM (`rec_ext_amm`)**: {s1['amm_files']} files, {s1['amm_rows']:,} rows",
        "- **Verdict**: Usable for walk-forward **training + validation + final exam** (pending S2 cross-check for recorder drop bias).",
        "",
    ]

    if s1["per_day"]:
        lines.append("| Day | Hours | Creates | Curve Trades | Distinct Mints |")
        lines.append("|---|---:|---:|---:|---:|")
        for d in sorted(s1["per_day"].keys()):
            v = s1["per_day"][d]
            lines.append(f"| {d} | {v['hours']} | {v['creates']:,} | {v['trades']:,} | {len(v['mints']):,} |")
        lines.append("")

    lines.append("## S2 — pumpdata.fun HF Sample (`ext/pumpdata_20261015`, CC BY 4.0)")
    if s2["present"]:
        lines.extend([
            f"- **Hours present**: {s2['hours']} (`{s2['min_ts']}` .. `{s2['max_ts']}`)",
            f"- **Total rows**: {s2['total_rows']:,} (landed {s2['landed_rows']:,}, failed {s2['failed_rows']:,})",
            f"- **Curve rows**: {s2['curve_rows']:,} | **PumpSwap rows**: {s2['pumpswap_rows']:,}",
            f"- **Distinct mints**: {s2['distinct_mints']:,} | **Creates (`launches/`)**: {s2['creates']:,}",
            "- **Verdict**: Usable for **ledger cross-check, cost-model calibration, and out-of-source rule check** (do not tune on it).",
        ])
    else:
        lines.extend([
            "- **Status**: Not downloaded yet at `ext/pumpdata_20261015/data/*.parquet`.",
            "- **Verdict**: Pending download.",
        ])

    lines.extend([
        "",
        "## S3 — MemeTrans (`ext/MemeTrans`)",
        "- **Verdict**: **Features & high-risk launch classifier ONLY** (migrated coins only — never use for launch profitability backtests).",
    ])

    with open(OUT_MD, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"Wrote {OUT_MD}")


if __name__ == "__main__":
    main()

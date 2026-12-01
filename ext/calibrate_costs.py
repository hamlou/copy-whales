#!/usr/bin/env python3
"""
Calibrate execution/cost model from S2 (pumpdata.fun 2026-10-15) using DuckDB.
Outputs ext/COST_MODEL_UPDATE.md (does NOT modify pump3/arena3.js).
"""

import argparse
import glob
import os
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_SRC = os.path.join(ROOT, "ext", "pumpdata_20261015")
OUT_MD = os.path.join(ROOT, "ext", "COST_MODEL_UPDATE.md")


def main():
    ap = argparse.ArgumentParser(description="Calibrate cost/failure model from S2")
    ap.add_argument("--src", default=DEFAULT_SRC, help="Path to pumpdata_20261015")
    args = ap.parse_args()

    data_glob = os.path.join(args.src, "data", "*.parquet")
    if not glob.glob(data_glob):
        raise SystemExit(f"No parquet files found at {data_glob}")

    con = duckdb.connect()

    # 1) Overall failed share by venue
    venue_stats = con.execute(f"""
        SELECT venue,
               COUNT(*) AS total,
               SUM(CASE WHEN failed THEN 1 ELSE 0 END) AS failed_cnt,
               SUM(CASE WHEN NOT failed THEN COALESCE(sol_lamports, 0) ELSE 0 END) / 1e9 AS landed_sol_vol,
               SUM(CASE WHEN failed THEN COALESCE(fee_lamports, 0) ELSE 0 END) / 1e9 AS failed_fees_sol
        FROM '{data_glob}'
        GROUP BY venue
        ORDER BY total DESC
    """).fetchall()

    # 2) Top 10 error codes
    top_errors = con.execute(f"""
        SELECT COALESCE(error, '<null>') AS err, COUNT(*) AS cnt
        FROM '{data_glob}'
        WHERE failed
        GROUP BY 1
        ORDER BY cnt DESC
        LIMIT 10
    """).fetchall()

    # 3) Median / mean fee_lamports of failed txs
    fee_stats = con.execute(f"""
        SELECT MEDIAN(fee_lamports) AS med_fee,
               AVG(fee_lamports) AS avg_fee,
               SUM(fee_lamports) / 1e9 AS total_failed_fee_sol
        FROM '{data_glob}'
        WHERE failed AND fee_lamports IS NOT NULL
    """).fetchone()

    # 4) Single-attempt failure rate: for each (wallet, mint, side), did its FIRST attempt land?
    first_attempt = con.execute(f"""
        WITH firsts AS (
            SELECT wallet, mint, side, failed, error,
                   ROW_NUMBER() OVER (PARTITION BY wallet, mint, side ORDER BY slot ASC, idx ASC, ts ASC) AS rn
            FROM '{data_glob}'
            WHERE wallet IS NOT NULL AND mint IS NOT NULL
        )
        SELECT COUNT(*) AS attempts,
               SUM(CASE WHEN failed THEN 1 ELSE 0 END) AS failed_first,
               SUM(CASE WHEN failed AND (
                   LOWER(COALESCE(error, '')) LIKE '%slippage%'
                   OR LOWER(COALESCE(error, '')) LIKE '%toomuchsol%'
                   OR LOWER(COALESCE(error, '')) LIKE '%toolittlesol%'
                   OR LOWER(COALESCE(error, '')) LIKE '%6002%'
                   OR LOWER(COALESCE(error, '')) LIKE '%6003%'
               ) THEN 1 ELSE 0 END) AS failed_slippage
        FROM firsts
        WHERE rn = 1
    """).fetchone()

    tot_att, fail_first, fail_slip = first_attempt
    fail_rate = (fail_first / tot_att * 100.0) if tot_att else 0.0
    slip_rate = (fail_slip / tot_att * 100.0) if tot_att else 0.0
    other_rate = ((fail_first - fail_slip) / tot_att * 100.0) if tot_att else 0.0

    lines = [
        "# MEMEBOT — Execution & Cost Model Calibration (S2: 2026-10-15)",
        "",
        "## 1. Raw Failure Share by Venue",
        "| Venue | Total Rows | Failed Rows | Fail % | Landed SOL Vol | Failed Fees (SOL) |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for venue, total, fcnt, lvol, ffee in venue_stats:
        fpct = (fcnt / total * 100.0) if total else 0.0
        lines.append(f"| {venue} | {total:,} | {fcnt:,} | {fpct:.2f}% | {lvol:,.1f} | {ffee:,.2f} |")

    lines.extend([
        "",
        "## 2. Failed Transaction Fees",
        f"- **Median failed fee**: {fee_stats[0]:,.0f} lamports ({fee_stats[0]/1e9:.6f} SOL)" if fee_stats[0] is not None else "- Median failed fee: n/a",
        f"- **Mean failed fee**: {fee_stats[1]:,.0f} lamports ({fee_stats[1]/1e9:.6f} SOL)" if fee_stats[1] is not None else "- Mean failed fee: n/a",
        f"- **Total failed fees**: {fee_stats[2]:,.2f} SOL" if fee_stats[2] is not None else "- Total failed fees: n/a",
        "",
        "## 3. Top 10 Error Codes",
        "| Error | Count |",
        "|---|---:|",
    ])
    for err, cnt in top_errors:
        lines.append(f"| `{err}` | {cnt:,} |")

    lines.extend([
        "",
        "## 4. Single-Attempt Failure Rate (First Attempt per wallet+mint+side)",
        f"- **First attempts**: {tot_att:,}",
        f"- **Failed on first attempt**: {fail_first:,} (**{fail_rate:.2f}%**)",
        f"  - Slippage-related errors: {fail_slip:,} (**{slip_rate:.2f}%**)",
        f"  - Other errors (compute/account/landing): {fail_first - fail_slip:,} (**{other_rate:.2f}%**)",
        "",
        "## 5. Proposed `pump3/arena3.js` Parameter Update (NOT applied yet)",
        f"- Current `arena3.js`: `LAND_FAIL = 0.04` (4%) + explicit slot-end slippage check (`tol`: 30% fast / 15% normal).",
        f"- Observed single-attempt non-slippage failure rate: **{other_rate:.2f}%** (raw all-attempt spam rate is much higher and must NOT be used directly).",
        f"- **Recommendation**: keep `LAND_FAIL` in range **{max(0.03, other_rate/100*0.8):.3f} – {min(0.15, max(0.04, other_rate/100*1.2)):.3f}** and keep explicit curve-state slippage simulation.",
    ])

    with open(OUT_MD, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"Wrote {OUT_MD}")


if __name__ == "__main__":
    main()

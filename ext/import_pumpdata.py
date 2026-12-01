#!/usr/bin/env python3
"""
Stream S2 (pumpdata.fun HF sample) parquet files with DuckDB into MEMEBOT rec format.
Outputs:
  - pump3/rec_pd/<hour>.jsonl.gz         (landed curve trades, creates, migrations)
  - pump3/rec_pd_amm/<hour>.jsonl.gz     (landed PumpSwap AMM trades)
  - pump3/rec_pd_failed/<hour>.jsonl.gz  (failed txs for calibration)

Usage:
  python3 ext/import_pumpdata.py [--src /root/memebot/ext/pumpdata_20261015]
"""

import argparse
import glob
import gzip
import json
import os
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_SRC = os.path.join(ROOT, "ext", "pumpdata_20261015")
WSOL_MINT = "So11111111111111111111111111111111111111112"


def to_ms(ts_val):
    v = float(ts_val)
    return int(v) if v > 1e12 else int(round(v * 1000))


def get_cols(con, parquet_glob):
    if not glob.glob(parquet_glob):
        return set()
    rows = con.execute(f"DESCRIBE SELECT * FROM '{parquet_glob}'").fetchall()
    return {r[0] for r in rows}


def main():
    ap = argparse.ArgumentParser(description="Convert pumpdata.fun S2 parquet to rec format")
    ap.add_argument("--src", default=DEFAULT_SRC, help="Path to pumpdata_20261015 directory")
    args = ap.parse_args()

    data_glob = os.path.join(args.src, "data", "*.parquet")
    launches_glob = os.path.join(args.src, "launches", "*.parquet")
    events_glob = os.path.join(args.src, "events", "*.parquet")
    grads_glob = os.path.join(args.src, "graduations", "*.parquet")

    if not glob.glob(data_glob):
        raise SystemExit(f"No parquet files found at {data_glob}")

    out_curve = os.path.join(ROOT, "pump3", "rec_pd")
    out_amm = os.path.join(ROOT, "pump3", "rec_pd_amm")
    out_fail = os.path.join(ROOT, "pump3", "rec_pd_failed")
    for d in (out_curve, out_amm, out_fail):
        os.makedirs(d, exist_ok=True)

    done_f = os.path.join(out_curve, "_done.txt")
    done = set(open(done_f).read().split()) if os.path.exists(done_f) else set()

    con = duckdb.connect()
    data_cols = get_cols(con, data_glob)
    launch_cols = get_cols(con, launches_glob)

    # Determine ts expression in seconds for hour bucketing
    ts_sec_expr = "CASE WHEN ts > 1e12 THEN ts / 1000.0 ELSE ts END"
    hours = [
        r[0] for r in con.execute(f"""
            SELECT DISTINCT strftime(to_timestamp({ts_sec_expr}), '%Y-%m-%dT%H') AS hr
            FROM '{data_glob}'
            ORDER BY 1
        """).fetchall()
        if r[0]
    ]

    todo = [h for h in hours if h not in done]
    print(f"Hours in S2: {len(hours)} | To import: {len(todo)}", flush=True)

    # Pre-index launches & graduations by hour (small tables compared to 42M trades)
    creates_by_hour = {}
    if launch_cols:
        q_filter = ""
        if "quote_mint" in launch_cols:
            q_filter = f"WHERE quote_mint IS NULL OR quote_mint IN ('{WSOL_MINT}', 'WSOL', 'SOL', '')"
        creator_col = "creator" if "creator" in launch_cols else ("user" if "user" in launch_cols else "''")
        name_col = "name" if "name" in launch_cols else "''"
        sym_col = "symbol" if "symbol" in launch_cols else "''"
        slot_col = "slot" if "slot" in launch_cols else "0"
        cur = con.execute(f"""
            SELECT strftime(to_timestamp({ts_sec_expr}), '%Y-%m-%dT%H') AS hr,
                   ts, {slot_col}, mint, {creator_col}, {name_col}, {sym_col}
            FROM '{launches_glob}' {q_filter}
        """)
        while True:
            batch = cur.fetchmany(50000)
            if not batch:
                break
            for hr, ts, slot, mint, creator, name, sym in batch:
                if not hr or not mint:
                    continue
                creates_by_hour.setdefault(hr, []).append([
                    to_ms(ts),
                    int(slot or 0),
                    [{"k": "c", "name": name or "", "sym": sym or "", "mint": mint, "user": creator or ""}],
                ])

    grads_by_hour = {}
    for g_glob in (events_glob, grads_glob):
        g_cols = get_cols(con, g_glob)
        if not g_cols:
            continue
        kind_filter = "WHERE kind IN ('complete', 'migration', 'migrated')" if "kind" in g_cols else ""
        slot_col = "slot" if "slot" in g_cols else "0"
        cur = con.execute(f"""
            SELECT strftime(to_timestamp({ts_sec_expr}), '%Y-%m-%dT%H') AS hr,
                   ts, {slot_col}, mint
            FROM '{g_glob}' {kind_filter}
        """)
        while True:
            batch = cur.fetchmany(50000)
            if not batch:
                break
            for hr, ts, slot, mint in batch:
                if not hr or not mint:
                    continue
                grads_by_hour.setdefault(hr, []).append([
                    to_ms(ts),
                    int(slot or 0),
                    [{"k": "done", "mint": mint}],
                ])

    pool_expr = "pool" if "pool" in data_cols else "''"
    idx_expr = "idx" if "idx" in data_cols else "0"
    err_expr = "error" if "error" in data_cols else "''"
    fee_expr = "fee_lamports" if "fee_lamports" in data_cols else "0"
    quote_filter = f"(quote_mint IS NULL OR quote_mint IN ('{WSOL_MINT}', 'WSOL', 'SOL', ''))" if "quote_mint" in data_cols else "TRUE"

    for h in todo:
        curve_rows = list(creates_by_hour.get(h, [])) + list(grads_by_hour.get(h, []))
        amm_rows = []
        fail_rows = []

        # Stream trades for this hour in batches of 50,000
        cur = con.execute(f"""
            SELECT ts, slot, {idx_expr}, venue, failed, mint, wallet, side,
                   sol_lamports, token_amount, r1, r2, r3, {fee_expr}, {err_expr}, {pool_expr}
            FROM '{data_glob}'
            WHERE strftime(to_timestamp({ts_sec_expr}), '%Y-%m-%dT%H') = ?
              AND (failed OR {quote_filter})
        """, [h])

        while True:
            batch = cur.fetchmany(50000)
            if not batch:
                break
            for ts, slot, idx, venue, failed, mint, wallet, side, sol_lam, tok_amt, r1, r2, r3, fee_lam, err, pool in batch:
                ts_ms = to_ms(ts)
                sl = int(slot or 0)
                if failed:
                    fail_rows.append([ts_ms, sl, int(idx or 0), wallet or "", mint or "", side or "", int(fee_lam or 0), err or ""])
                    continue
                if sol_lam is None or tok_amt is None or r1 is None or r2 is None:
                    continue
                is_buy = (str(side).lower() == "buy")
                if venue == "curve":
                    if r3 is None:
                        continue
                    curve_rows.append([
                        ts_ms,
                        sl,
                        [{
                            "k": "t",
                            "mint": mint,
                            "sol": float(sol_lam) / 1e9,
                            "tk": int(round(float(tok_amt))),
                            "buy": is_buy,
                            "user": wallet or "",
                            "vSol": int(round(float(r1))),
                            "vTok": int(round(float(r2))),
                            "realSol": int(round(float(r3))),
                        }],
                    ])
                elif venue == "pumpswap":
                    vsol = float(r1) / 1e9
                    vtok = float(r2) / 1e6
                    px = (vsol / vtok) if vtok > 0 else 0.0
                    amm_rows.append([
                        ts_ms,
                        sl,
                        mint,
                        pool or "",
                        wallet or "",
                        is_buy,
                        float(sol_lam) / 1e9,
                        float(tok_amt) / 1e6,
                        vsol,
                        vtok,
                        px,
                    ])

        # Filter curve_rows? Note: quote_mint filter applied via query if needed; apply WSOL check on failed vs landed above
        curve_rows.sort(key=lambda r: (r[0], r[1], 0 if r[2][0]["k"] == "c" else 1))
        amm_rows.sort(key=lambda r: (r[0], r[1]))
        fail_rows.sort(key=lambda r: (r[0], r[1], r[2]))

        with gzip.open(os.path.join(out_curve, f"{h}.jsonl.gz"), "wt", encoding="utf-8") as g:
            for r in curve_rows:
                g.write(json.dumps(r, separators=(",", ":")) + "\n")
        with gzip.open(os.path.join(out_amm, f"{h}.jsonl.gz"), "wt", encoding="utf-8") as g:
            for r in amm_rows:
                g.write(json.dumps(r, separators=(",", ":")) + "\n")
        with gzip.open(os.path.join(out_fail, f"{h}.jsonl.gz"), "wt", encoding="utf-8") as g:
            for r in fail_rows:
                g.write(json.dumps(r, separators=(",", ":")) + "\n")

        with open(done_f, "a", encoding="utf-8") as df:
            df.write(h + "\n")
        print(f"{h}: curve+ev={len(curve_rows):,} amm={len(amm_rows):,} failed={len(fail_rows):,}", flush=True)


if __name__ == "__main__":
    main()

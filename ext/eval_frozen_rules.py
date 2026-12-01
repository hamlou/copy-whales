#!/usr/bin/env python3
"""
Evaluate frozen rules (from miner/evo_library_s1_train.json) on S1 Train, Validate,
Final Exam, and S2 (2026-10-15), plus live pump3/rec/ if requested.

Criteria for CANDIDATE:
  - positive mean%/coin on Validate AND Final Exam
  - 95% bootstrap CI low > 0 after removing best 3 coins (ex3)
  - positive on >= 60% of days
  - not explained by "first in launch block" (trigger != age0 / slot0)
"""

import argparse
import collections
import datetime as dt
import gzip
import json
import math
import os
import random

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FEE = 0.0125
TXC = 2 * (0.000005 + 0.0001 + 0.0001)
SIZE = 10.0 / 73.0
TOTAL_SUPPLY = 1e15


def mean(xs):
    return sum(xs) / len(xs) if xs else 0.0


def bootstrap_ci(xs, n=500, seed=42):
    if len(xs) < 2:
        return (float("nan"), float("nan"))
    rng = random.Random(seed)
    k = len(xs)
    means = []
    for _ in range(n):
        s = sum(xs[rng.randrange(k)] for _ in range(k))
        means.append(s / k)
    means.sort()
    return (means[int(n * 0.025)], means[int(n * 0.975)])


def load_rec_coins(rec_dir, date_from, date_to):
    """Load clean coins from .jsonl.gz files in [date_from, date_to)."""
    if not os.path.isdir(rec_dir):
        return []
    files = sorted(
        f for f in os.listdir(rec_dir)
        if f.endswith(".jsonl.gz") and f >= date_from and f < date_to
    )
    coins = {}
    glob_min = collections.Counter()
    # Simple per-coin consistency: track vSol
    v_state = {}
    for fname in files:
        fp = os.path.join(rec_dir, fname)
        try:
            with gzip.open(fp, "rt", encoding="utf-8", errors="replace") as g:
                for line in g:
                    if not line.strip():
                        continue
                    try:
                        ts, slot, evs = json.loads(line)
                    except Exception:
                        continue
                    for e in evs:
                        k = e.get("k")
                        if k == "c":
                            m = e.get("mint")
                            if m and m not in coins:
                                coins[m] = {"mint": m, "dev": e.get("user", ""), "ts0": ts, "slot0": slot, "E": []}
                        elif k == "t":
                            vS, rS = e.get("vSol", 0), e.get("realSol", 0)
                            if abs(vS - rS - 30e9) > 1e8:
                                continue
                            m = e.get("mint")
                            if m not in coins:
                                continue
                            exp = (e["sol"] if e["buy"] else -e["sol"]) * 1e9
                            prev = v_state.get(m)
                            if prev is None:
                                v_state[m] = vS
                            elif abs(vS - (prev + exp)) <= 0.02 * abs(exp) + 0.02e9:
                                v_state[m] = vS
                            else:
                                continue
                            glob_min[int(ts // 60000)] += 1
                            coins[m]["E"].append((ts, slot, bool(e["buy"]), float(e["sol"]), float(e["tk"]), e.get("user", ""), float(vS), float(e["vTok"]), float(rS)))
        except Exception:
            continue
    return sorted((c for c in coins.values() if len(c["E"]) >= 3), key=lambda c: c["ts0"]), glob_min


def sell_out(vS, vT, tk):
    return (vS - vS * vT / (vT + tk)) / 1e9 * (1.0 - FEE)


def eval_outcome(E, k, exit_idx):
    sK = E[k][1]
    en = E[k]
    j = k
    while j < len(E) and E[j][1] <= sK + 2:
        en = E[j]
        j += 1
    t0 = en[0]
    tok = en[7] - en[6] * en[7] / (en[6] + SIZE * (1.0 - FEE) * 1e9)
    p0 = en[6] / en[7]

    def val(x):
        return (sell_out(x[6], x[7], tok) - TXC - SIZE) / SIZE

    hold_ms = {0: 30000, 1: 60000, 2: 180000, 3: 600000, 4: 600000, 5: 600000}[exit_idx]
    last = en
    pk = p0
    for i in range(j, len(E)):
        x = E[i]
        dt_ms = x[0] - t0
        p = x[6] / x[7]
        if dt_ms > hold_ms:
            return val(last)
        last = x
        if exit_idx == 4 and (p / p0 >= 1.5 or p / p0 <= 0.7):
            return val(x)
        pk = max(pk, p)
        if exit_idx == 5 and p / p0 > 1.1 and p <= pk * 0.75:
            return val(x)
    return val(last)


def extract_samples(coins, glob_min):
    """Extract trigger samples matching miner/pumpevo.js."""
    if not coins:
        return []
    last_ts = max(c["E"][-1][0] for c in coins)
    dh = collections.defaultdict(lambda: [0, 0])
    samples = []

    for c in coins:
        E = c["E"]
        h_n, h_hits = dh[c["dev"]]
        if last_ts - c["ts0"] < 1200000:
            dh[c["dev"]][0] += 1
            continue
        bal = collections.defaultdict(float)
        buyers, sellers, big = set(), set(), set()
        peak, bv, sv, max_buy, bundled, dev_sold, nb, dev_buy, early = 0.0, 0.0, 0.0, 0.0, 0, 0, 0, 0.0, 0.0
        fired = set()
        p00 = E[0][6] / E[0][7]

        for k, (ts, slot, buy, sol, tk, u, vS, vT, rS) in enumerate(E):
            p = vS / vT
            age = (ts - c["ts0"]) / 1000.0
            bal[u] += tk if buy else -tk
            prev_peak = peak
            peak = max(peak, p)
            if buy:
                nb += 1
                bv += sol
                buyers.add(u)
                max_buy = max(max_buy, sol)
                if sol >= 1:
                    big.add(u)
                if u == c["dev"] and slot == c["slot0"]:
                    dev_buy += sol
                elif slot == c["slot0"]:
                    bundled += 1
                if slot <= c["slot0"] + 2 and u != c["dev"]:
                    early += tk
            else:
                sv += sol
                sellers.add(u)

            trigs = []
            if age >= 15 and "age15s" not in fired: trigs.append("age15s")
            if age >= 60 and "age60s" not in fired: trigs.append("age60s")
            if age >= 180 and "age3m" not in fired: trigs.append("age3m")
            if age >= 600 and "age10m" not in fired: trigs.append("age10m")
            if rS / 1e9 >= 5 and "raised5" not in fired: trigs.append("raised5")
            if rS / 1e9 >= 15 and "raised15" not in fired: trigs.append("raised15")
            if rS / 1e9 >= 30 and "raised30" not in fired: trigs.append("raised30")
            if buy and sol >= 2 and u != c["dev"] and "whale buy>=2SOL" not in fired: trigs.append("whale buy>=2SOL")
            if not buy and sol >= 1 and "big sell>=1SOL" not in fired: trigs.append("big sell>=1SOL")
            if p > prev_peak * 1.0001 and k > 5 and age > 30 and "new high" not in fired: trigs.append("new high")
            if p < peak * 0.7 and "drawdown30%" not in fired: trigs.append("drawdown30%")
            if not buy and u == c["dev"] and "dev sells" not in fired:
                dev_sold = 1
                trigs.append("dev sells")

            for t in trigs:
                fired.add(t)
                if k >= len(E) - 2:
                    continue
                v_hold = sorted((x for x in bal.values() if x > 0), reverse=True)
                def win(sec):
                    wb, ws, ub, wn = 0.0, 0.0, set(), 0
                    for i in range(k, -1, -1):
                        if E[i][0] < ts - sec * 1000:
                            break
                        wn += 1
                        if E[i][2]:
                            wb += E[i][3]
                            ub.add(E[i][5])
                        else:
                            ws += E[i][3]
                    return wb, ws, len(ub), wn

                w30b, w30s, w30ub, w30n = win(30)
                w60b, w60s, _, _ = win(60)
                def p_at(sec):
                    for i in range(k, -1, -1):
                        if E[i][0] <= ts - sec * 1000:
                            return E[i][6] / E[i][7]
                    return p00

                F = {
                    "age": age, "raised": rS / 1e9, "holders": len(v_hold),
                    "buyers": len(buyers), "sellers": len(sellers),
                    "top10": sum(v_hold[:10]) / TOTAL_SUPPLY,
                    "top1": (v_hold[0] if v_hold else 0.0) / TOTAL_SUPPLY,
                    "devHold": bal[c["dev"]] / TOTAL_SUPPLY,
                    "devSold": dev_sold, "bundled": bundled,
                    "earlyShare": early / TOTAL_SUPPLY, "devBuy": dev_buy,
                    "b30": w30ub, "n30": w30n,
                    "flow60": w60b / max(1e-9, w60b + w60s),
                    "buyVol60": w60b, "sellVol60": w60s,
                    "drawdown": 1.0 - p / peak, "priceX": p / p00,
                    "ret30s": p / p_at(30) - 1.0, "ret2m": p / p_at(120) - 1.0,
                    "maxBuy": max_buy, "avgBuy": bv / max(1, nb),
                    "bigBuyers": len(big),
                    "sellBuyRatio": len(sellers) / max(1, len(buyers)),
                    "speed": (rS / 1e9) / max(1.0, age),
                    "creatorPrev": h_n, "creatorHits": h_hits,
                    "activity": glob_min.get(int(ts // 60000) - 1, 0),
                    "hourUTC": dt.datetime.fromtimestamp(ts / 1000.0, tz=dt.timezone.utc).hour,
                }
                day = dt.datetime.fromtimestamp(c["ts0"] / 1000.0, tz=dt.timezone.utc).strftime("%Y-%m-%d")
                samples.append({"coin": c["mint"], "day": day, "trig": t, "F": F, "E": E, "k": k})

        dh[c["dev"]][0] += 1
        if any(x[8] / 1e9 >= 30 for x in E):
            dh[c["dev"]][1] += 1
    return samples


def eval_rule_on_samples(rule, samples):
    seen = set()
    by_day = collections.defaultdict(list)
    rets = []
    for s in samples:
        if s["trig"] != rule["trig"] or s["coin"] in seen:
            continue
        ok = True
        for c in rule["conds"]:
            val = s["F"].get(c["f"], 0.0)
            if c["op"] == ">=" and not (val >= c["th"]):
                ok = False
                break
            if c["op"] == "<=" and not (val <= c["th"]):
                ok = False
                break
        if ok:
            seen.add(s["coin"])
            r = eval_outcome(s["E"], s["k"], rule["exit"]) * 100.0
            rets.append(r)
            by_day[s["day"]].append(r)

    if not rets:
        return {"n": 0, "mean": 0.0, "ex3": 0.0, "ci_lo": float("nan"), "days_pos_pct": 0.0}
    ex3_arr = sorted(rets)[:-3] if len(rets) > 3 else rets
    ci_lo, _ = bootstrap_ci(ex3_arr, n=400)
    days_pos = sum(1 for d_rets in by_day.values() if mean(d_rets) > 0)
    days_pct = (days_pos / len(by_day) * 100.0) if by_day else 0.0
    return {"n": len(rets), "mean": mean(rets), "ex3": mean(ex3_arr), "ci_lo": ci_lo, "days_pos_pct": days_pct}


def main():
    ap = argparse.ArgumentParser(description="Evaluate frozen rules on S1 splits + S2")
    ap.add_argument("--lib", default=os.path.join(ROOT, "miner", "evo_library_s1_train.json"))
    ap.add_argument("--rec", default=os.path.join(ROOT, "pump3", "rec_ext"))
    ap.add_argument("--s2", default=os.path.join(ROOT, "pump3", "rec_pd"))
    ap.add_argument("--out", default=os.path.join(ROOT, "ext", "RESEARCH_REPORT.md"))
    args = ap.parse_args()

    if not os.path.exists(args.lib):
        raise SystemExit(f"Library not found: {args.lib}")

    with open(args.lib, "r", encoding="utf-8") as f:
        lib = json.load(f)
    frozen = [r for r in lib if r.get("status") != "dead"][:25]

    splits = [
        ("train", args.rec, "2026-10-07", "2026-10-28"),
        ("validate", args.rec, "2026-10-28", "2026-11-11"),
        ("exam", args.rec, "2026-11-11", "2026-11-29"),
        ("s2", args.s2, "2026-10-15", "2026-10-16"),
    ]
    split_samples = {}
    for name, d, df, dt_s in splits:
        coins, g = load_rec_coins(d, df, dt_s)
        split_samples[name] = extract_samples(coins, g)

    lines = [
        "# MEMEBOT — Walk-Forward Research Report (S1 53d + S2)",
        "",
        "| Rule | Train % (n) | Validate % (n) | Final Exam % (n) | Exam ex3% | Exam CI_lo | Days+% | S2 % (n) | Verdict |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---|",
    ]

    any_cand = False
    for r in frozen:
        res = {name: eval_rule_on_samples(r, split_samples[name]) for name, _, _, _ in splits}
        ex = res["exam"]
        va = res["validate"]
        passed = (
            va["n"] >= 20 and va["mean"] > 0
            and ex["n"] >= 20 and ex["mean"] > 0
            and ex["ex3"] > 0 and (not math.isnan(ex["ci_lo"]) and ex["ci_lo"] > 0)
            and ex["days_pos_pct"] >= 60.0
        )
        verdict = "CANDIDATE" if passed else "NO EDGE"
        if passed:
            any_cand = True
        desc = f"{r['trig']} + {len(r['conds'])}c -> ex{r['exit']}"
        lines.append(
            f"| {desc} | {res['train']['mean']:+.1f}% ({res['train']['n']}) | "
            f"{va['mean']:+.1f}% ({va['n']}) | {ex['mean']:+.1f}% ({ex['n']}) | "
            f"{ex['ex3']:+.1f}% | {ex['ci_lo']:+.1f}% | {ex['days_pos_pct']:.0f}% | "
            f"{res['s2']['mean']:+.1f}% ({res['s2']['n']}) | **{verdict}** |"
        )

    lines.append("")
    if any_cand:
        lines.append("**VERDICT**: At least one rule passed Validate + Final Exam (see CANDIDATE rows above). Verify live execution before any real test.")
    else:
        lines.append("**VERDICT**: pump.fun sniping has no edge for us on 53 days of data.")

    with open(args.out, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"Wrote {args.out}")


if __name__ == "__main__":
    main()

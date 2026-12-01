#!/usr/bin/env python3
"""
Walk-forward "Best Group" portfolio evaluator for MEMEBOT (paper trading only).
Selects N=5 and N=10 bots on past days only (ranked by ex3, max 2 per family,
clones >=80% coin overlap removed), paper-trades them on the NEXT day,
and compares against average bot, random bots, and a fixed initial group.
"""

import argparse
import csv
import datetime as dt
import math
import os
import random
from collections import defaultdict

CONTAM_CUTOFF_TS = dt.datetime(2026, 11, 27, 14, 27, 0, tzinfo=dt.timezone.utc).timestamp()
OUTAGE_START_TS = dt.datetime(2026, 11, 27, 23, 42, 0, tzinfo=dt.timezone.utc).timestamp()
OUTAGE_END_TS = dt.datetime(2026, 11, 28, 11, 43, 0, tzinfo=dt.timezone.utc).timestamp()
PARTIAL_DAYS = {"2026-11-27", "2026-11-28"}


def parse_ts(s: str):
    if not s:
        return None
    s = s.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        d = dt.datetime.fromisoformat(s)
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone.utc)
        return d.timestamp()
    except Exception:
        return None


def load_trades(csv_path: str):
    """Load and hygiene-filter trades2.csv."""
    trades = []
    with open(csv_path, "r", encoding="utf-8", errors="replace") as f:
        reader = csv.reader(f)
        header = next(reader, None)
        if not header:
            return trades
        for row in reader:
            if len(row) < 12:
                continue
            ts = parse_ts(row[1]) or parse_ts(row[0])
            if ts is None or ts < CONTAM_CUTOFF_TS:
                continue
            if OUTAGE_START_TS <= ts <= OUTAGE_END_TS:
                continue
            try:
                ret_pct = float(row[9])
                pnl_usd = float(row[10])
            except ValueError:
                continue
            day = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc).strftime("%Y-%m-%d")
            trades.append({
                "ts": ts,
                "day": day,
                "mint": row[2],
                "bot": row[3],
                "family": row[4],
                "safe": row[5] == "1",
                "ret_pct": ret_pct,
                "pnl_usd": pnl_usd,
            })
    return trades


def compute_ex3(coin_rets):
    if not coin_rets:
        return -999.0
    if len(coin_rets) <= 3:
        return sum(coin_rets) / len(coin_rets)
    s = sorted(coin_rets)[:-3]
    return sum(s) / len(s)


def declone_and_select(past_trades, n_bots: int, min_coins: int = 20, max_per_family: int = 2):
    """
    Rank bots on past_trades by ex3 (per-coin return), remove clones
    (same family + >=80% coin overlap), cap max_per_family, return top n_bots.
    """
    bot_coins = defaultdict(lambda: defaultdict(list))
    bot_fam = {}
    for t in past_trades:
        if t["family"] == "random":
            continue
        bot_coins[t["bot"]][t["mint"]].append(t["ret_pct"])
        bot_fam[t["bot"]] = t["family"]

    candidates = []
    for bot, mint_map in bot_coins.items():
        if len(mint_map) < min_coins:
            continue
        coin_rets = [sum(v) / len(v) for v in mint_map.values()]
        ex3 = compute_ex3(coin_rets)
        candidates.append((ex3, bot, bot_fam[bot], set(mint_map.keys())))

    candidates.sort(key=lambda x: x[0], reverse=True)

    selected = []
    fam_counts = defaultdict(int)
    selected_mints_by_fam = defaultdict(list)

    for ex3, bot, fam, mints in candidates:
        if fam_counts[fam] >= max_per_family:
            continue
        is_clone = False
        for prev_mints in selected_mints_by_fam[fam]:
            denom = max(len(mints), len(prev_mints))
            if denom > 0 and (len(mints & prev_mints) / denom) >= 0.80:
                is_clone = True
                break
        if is_clone:
            continue
        selected.append(bot)
        fam_counts[fam] += 1
        selected_mints_by_fam[fam].append(mints)
        if len(selected) >= n_bots:
            break

    return selected


def max_drawdown(daily_pnls):
    cum = 0.0
    peak = 0.0
    mdd = 0.0
    for p in daily_pnls:
        cum += p
        if cum > peak:
            peak = cum
        dd = peak - cum
        if dd > mdd:
            mdd = dd
    return mdd


def evaluate_walkforward(trades, n_bots: int, min_coins_select: int = 20, seed: int = 42):
    """
    Walk-forward evaluation across UTC days.
    Returns summary dict with daily logs and comparisons.
    """
    by_day = defaultdict(list)
    for t in trades:
        by_day[t["day"]].append(t)

    days = sorted(by_day.keys())
    if len(days) < 2:
        return {
            "n": n_bots,
            "days": 0,
            "reason": "Need at least 2 days of clean data for walk-forward.",
        }

    rng = random.Random(seed)
    fixed_group = None
    daily_logs = []

    for i in range(1, len(days)):
        day = days[i]
        past_days = days[:i]
        past_trades = [t for d in past_days for t in by_day[d]]
        day_trades = by_day[day]

        selected = declone_and_select(past_trades, n_bots=n_bots, min_coins=min_coins_select)
        if fixed_group is None and selected:
            fixed_group = list(selected)

        # Active bots on `day`
        bot_day_pnl = defaultdict(float)
        bot_day_ret = defaultdict(lambda: defaultdict(list))
        rnd_bots = set()
        all_bots = set()
        for t in day_trades:
            bot_day_pnl[t["bot"]] += t["pnl_usd"]
            bot_day_ret[t["bot"]][t["mint"]].append(t["ret_pct"])
            all_bots.add(t["bot"])
            if t["family"] == "random" and not t["safe"]:
                rnd_bots.add(t["bot"])

        if not selected or not all_bots:
            continue

        wf_pnl = sum(bot_day_pnl[b] for b in selected)
        avg_bot_pnl = (sum(bot_day_pnl[b] for b in all_bots) / len(all_bots)) * len(selected)

        rnd_list = sorted(rnd_bots) if rnd_bots else sorted(all_bots)
        # Monte Carlo average of N random bots over 50 draws for low-variance baseline
        rnd_draws = []
        k = min(len(selected), len(rnd_list))
        for _ in range(50):
            sample = rng.sample(rnd_list, k)
            rnd_draws.append(sum(bot_day_pnl[b] for b in sample))
        rnd_pnl = sum(rnd_draws) / len(rnd_draws) if rnd_draws else 0.0

        fixed_pnl = sum(bot_day_pnl[b] for b in (fixed_group or []))

        # Compute per-coin mean % return for the group on this day (for $1000 framing)
        grp_coin_rets = []
        for b in selected:
            for mint, rets in bot_day_ret[b].items():
                grp_coin_rets.append(sum(rets) / len(rets))
        grp_mean_ret = (sum(grp_coin_rets) / len(grp_coin_rets)) if grp_coin_rets else 0.0

        daily_logs.append({
            "day": day,
            "partial": day in PARTIAL_DAYS,
            "bots_selected": len(selected),
            "wf_pnl": wf_pnl,
            "avg_pnl": avg_bot_pnl,
            "rnd_pnl": rnd_pnl,
            "fixed_pnl": fixed_pnl,
            "grp_mean_ret": grp_mean_ret,
            "beat_avg": wf_pnl > avg_bot_pnl,
            "beat_rnd": wf_pnl > rnd_pnl,
            "beat_both": (wf_pnl > avg_bot_pnl) and (wf_pnl > rnd_pnl),
        })

    if not daily_logs:
        return {"n": n_bots, "days": 0, "reason": "No walk-forward days with active selections."}

    # Evaluate on non-partial days if available, otherwise all days
    eval_logs = [d for d in daily_logs if not d["partial"]]
    if not eval_logs:
        eval_logs = daily_logs

    wf_pnls = [d["wf_pnl"] for d in eval_logs]
    avg_pnls = [d["avg_pnl"] for d in eval_logs]
    rnd_pnls = [d["rnd_pnl"] for d in eval_logs]
    fixed_pnls = [d["fixed_pnl"] for d in eval_logs]

    cum_wf = sum(wf_pnls)
    cum_avg = sum(avg_pnls)
    cum_rnd = sum(rnd_pnls)
    cum_fixed = sum(fixed_pnls)

    n_days = len(eval_logs)
    days_beat_rnd = sum(1 for d in eval_logs if d["beat_rnd"])
    days_beat_avg = sum(1 for d in eval_logs if d["beat_avg"])
    days_beat_both = sum(1 for d in eval_logs if d["beat_both"])

    # $1000 split over N bots ($100 bankroll per bot in arena3 -> scale by 1000 / (100 * N))
    scale = 1000.0 / (100.0 * n_bots)
    val_1000_wf = 1000.0 + cum_wf * scale
    val_1000_avg = 1000.0 + cum_avg * scale
    val_1000_rnd = 1000.0 + cum_rnd * scale

    proven = (n_days >= 14) and ((days_beat_both / n_days) >= 0.60)

    return {
        "n": n_bots,
        "days": n_days,
        "total_logged_days": len(daily_logs),
        "cum_wf": cum_wf,
        "cum_avg": cum_avg,
        "cum_rnd": cum_rnd,
        "cum_fixed": cum_fixed,
        "max_dd": max_drawdown(wf_pnls),
        "days_beat_rnd": days_beat_rnd,
        "days_beat_avg": days_beat_avg,
        "days_beat_both": days_beat_both,
        "val_1000_wf": val_1000_wf,
        "val_1000_avg": val_1000_avg,
        "val_1000_rnd": val_1000_rnd,
        "proven": proven,
        "verdict": "PROVEN GROUP" if proven else "no proven group",
        "daily_logs": daily_logs,
        "latest_selection": declone_and_select(trades, n_bots=n_bots, min_coins=min_coins_select),
    }


def format_group_report(res5, res10) -> str:
    lines = ["WALK-FORWARD GROUP PORTFOLIO (select on past days -> trade next day)"]
    for res in (res5, res10):
        n = res["n"]
        if res["days"] == 0:
            lines.append(f"  N={n}: {res.get('reason', 'no data')}")
            continue
        lines.append(
            f"  N={n} ({res['days']} full days): WF net ${res['cum_wf']:+.2f} (maxDD ${res['max_dd']:.2f}) | "
            f"avgBot ${res['cum_avg']:+.2f} | random ${res['cum_rnd']:+.2f} | fixed ${res['cum_fixed']:+.2f}"
        )
        lines.append(
            f"    $1000 split over N={n} -> ${res['val_1000_wf']:.0f} "
            f"(vs avgBot ${res['val_1000_avg']:.0f}, random ${res['val_1000_rnd']:.0f}) | "
            f"beat random {res['days_beat_rnd']}/{res['days']}d, beat both {res['days_beat_both']}/{res['days']}d -> {res['verdict']}"
        )
        if res.get("latest_selection"):
            lines.append(f"    next-day picks: {', '.join(res['latest_selection'])}")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser(description="Walk-forward group portfolio evaluator")
    ap.add_argument("csv_path", help="Path to trades2.csv")
    ap.add_argument("--min-coins", type=int, default=20, help="Min past coins to select a bot")
    ap.add_argument("--out", default="", help="Optional output text file")
    args = ap.parse_args()

    trades = load_trades(args.csv_path)
    res5 = evaluate_walkforward(trades, n_bots=5, min_coins_select=args.min_coins)
    res10 = evaluate_walkforward(trades, n_bots=10, min_coins_select=args.min_coins)
    report = format_group_report(res5, res10)
    print(report)
    if args.out:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(report + "\n")


if __name__ == "__main__":
    main()

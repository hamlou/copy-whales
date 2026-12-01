#!/usr/bin/env python3
"""
Daily scoreboard for MEMEBOT (paper trading only).
Usage:
  python3 scoreboard.py /root/memebot/pump3/trades2.csv --min-coins 60 --out /root/memebot/scoreboard
"""

import argparse
import csv
import datetime as dt
import math
import os
import random
from collections import defaultdict

from group import (
    PARTIAL_DAYS,
    compute_ex3,
    evaluate_walkforward,
    format_group_report,
    load_trades,
)


def mean(xs):
    return sum(xs) / len(xs) if xs else 0.0


def stdev(xs):
    if len(xs) < 2:
        return 0.0
    m = mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def bootstrap_ci(xs, n=500, seed=42):
    if len(xs) < 2:
        return (float("nan"), float("nan"))
    rng = random.Random(seed)
    k = len(xs)
    means = []
    for _ in range(n):
        s = 0.0
        for _ in range(k):
            s += xs[rng.randrange(k)]
        means.append(s / k)
    means.sort()
    return (means[int(n * 0.025)], means[int(n * 0.975)])


def welch_t(a, b):
    if len(a) < 2 or len(b) < 2:
        return 0.0
    va = stdev(a) ** 2 / len(a)
    vb = stdev(b) ** 2 / len(b)
    denom = math.sqrt(va + vb)
    return (mean(a) - mean(b)) / denom if denom > 0 else 0.0


def spearman_corr(x_map, y_map):
    common = [k for k in x_map if k in y_map]
    n = len(common)
    if n < 5:
        return None
    def rank_dict(vals):
        ordered = sorted(vals.items(), key=lambda kv: kv[1])
        ranks = {}
        i = 0
        while i < len(ordered):
            j = i
            while j + 1 < len(ordered) and ordered[j + 1][1] == ordered[i][1]:
                j += 1
            r = (i + j) / 2.0 + 1.0
            for k in range(i, j + 1):
                ranks[ordered[k][0]] = r
            i = j + 1
        return ranks

    rx = rank_dict({k: x_map[k] for k in common})
    ry = rank_dict({k: y_map[k] for k in common})
    mx = (n + 1) / 2.0
    num = sum((rx[k] - mx) * (ry[k] - mx) for k in common)
    denx = math.sqrt(sum((rx[k] - mx) ** 2 for k in common))
    deny = math.sqrt(sum((ry[k] - mx) ** 2 for k in common))
    if denx == 0 or deny == 0:
        return None
    return num / (denx * deny)


def assign_clone_clusters(rows):
    """
    Cluster bots within the same family if coin-set overlap >= 80%.
    Rows must be sorted by ex3_pct descending so the best bot becomes cluster_rep.
    """
    clusters_by_fam = defaultdict(list)  # fam -> list of (cluster_id, rep_mints)
    for r in rows:
        fam = r["family"]
        mints = r["_mints"]
        assigned = None
        for cid, rep_mints in clusters_by_fam[fam]:
            denom = max(len(mints), len(rep_mints))
            if denom > 0 and (len(mints & rep_mints) / denom) >= 0.80:
                assigned = cid
                break
        if assigned is None:
            idx = len(clusters_by_fam[fam]) + 1
            assigned = f"{fam}#{idx}"
            clusters_by_fam[fam].append((assigned, mints))
            r["cluster_rep"] = True
        else:
            r["cluster_rep"] = False
        r["clone_cluster"] = assigned


def compute_rank_stability(trades, min_day_coins=5):
    """Compute day-to-day Spearman rank correlation and top-25 overlap."""
    by_day_bot_coin = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    for t in trades:
        by_day_bot_coin[t["day"]][t["bot"]][t["mint"]].append(t["ret_pct"])

    days = sorted(by_day_bot_coin.keys())
    day_scores = {}
    for d in days:
        scores = {}
        for b, mmap in by_day_bot_coin[d].items():
            if len(mmap) >= min_day_coins:
                scores[b] = mean([mean(v) for v in mmap.values()])
        if scores:
            day_scores[d] = scores

    eval_days = [d for d in sorted(day_scores.keys())]
    results = []
    for i in range(1, len(eval_days)):
        d_prev, d_curr = eval_days[i - 1], eval_days[i]
        s_prev, s_curr = day_scores[d_prev], day_scores[d_curr]
        corr = spearman_corr(s_prev, s_curr)
        top25_prev = {b for b, _ in sorted(s_prev.items(), key=lambda kv: kv[1], reverse=True)[:25]}
        top25_curr = {b for b, _ in sorted(s_curr.items(), key=lambda kv: kv[1], reverse=True)[:25]}
        overlap = len(top25_prev & top25_curr)
        results.append({
            "pair": f"{d_prev}->{d_curr}",
            "partial": (d_prev in PARTIAL_DAYS) or (d_curr in PARTIAL_DAYS),
            "corr": corr,
            "top25_overlap": overlap,
        })
    return results


def compute_daily_top10_concentration(trades):
    """For each day, count how many distinct coins produced the top 10 bots' profit."""
    by_day_bot_pnl = defaultdict(lambda: defaultdict(float))
    by_day_bot_coin_pnl = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
    for t in trades:
        by_day_bot_pnl[t["day"]][t["bot"]] += t["pnl_usd"]
        by_day_bot_coin_pnl[t["day"]][t["bot"]][t["mint"]] += t["pnl_usd"]

    out = []
    for d in sorted(by_day_bot_pnl.keys()):
        top10 = sorted(by_day_bot_pnl[d].items(), key=lambda kv: kv[1], reverse=True)[:10]
        pos_coins = set()
        coin_contrib = defaultdict(float)
        total_pos_profit = 0.0
        for b, _ in top10:
            for mint, pnl in by_day_bot_coin_pnl[d][b].items():
                if pnl > 0:
                    pos_coins.add(mint)
                    coin_contrib[mint] += pnl
                    total_pos_profit += pnl
        # Also count how many top coins make 80% of that profit
        sorted_c = sorted(coin_contrib.values(), reverse=True)
        acc = 0.0
        n80 = 0
        for v in sorted_c:
            acc += v
            n80 += 1
            if total_pos_profit > 0 and acc >= 0.80 * total_pos_profit:
                break
        out.append({
            "day": d,
            "partial": d in PARTIAL_DAYS,
            "top10_net": sum(p for _, p in top10),
            "distinct_pos_coins": len(pos_coins),
            "coins_for_80pct": n80,
        })
    return out


def analyze_bots(trades, min_coins: int):
    # Random baseline (unfiltered random bots)
    rnd_coin_map = defaultdict(list)
    bot_trades = defaultdict(list)
    for t in trades:
        bot_trades[t["bot"]].append(t)
        if t["family"] == "random" and not t["safe"]:
            rnd_coin_map[t["mint"]].append(t["ret_pct"])
    rnd_base_rets = [mean(v) for v in rnd_coin_map.values()]
    rnd_base_mean = mean(rnd_base_rets)

    # Distribution of random bot mean%/coin (for percentile vs random)
    rnd_bot_means = []
    for b, ts in bot_trades.items():
        if ts[0]["family"] == "random" and not ts[0]["safe"]:
            mmap = defaultdict(list)
            for t in ts:
                mmap[t["mint"]].append(t["ret_pct"])
            if len(mmap) >= min(15, min_coins):
                rnd_bot_means.append(mean([mean(v) for v in mmap.values()]))
    rnd_bot_means.sort()

    rows = []
    for bot, ts in bot_trades.items():
        fam = ts[0]["family"]
        safe = ts[0]["safe"]

        coin_rets_map = defaultdict(list)
        coin_pnls_map = defaultdict(float)
        coin_ts_map = {}
        day_coin_rets = defaultdict(lambda: defaultdict(list))

        for t in ts:
            m = t["mint"]
            coin_rets_map[m].append(t["ret_pct"])
            coin_pnls_map[m] += t["pnl_usd"]
            if m not in coin_ts_map or t["ts"] < coin_ts_map[m]:
                coin_ts_map[m] = t["ts"]
            day_coin_rets[t["day"]][m].append(t["ret_pct"])

        n_coins = len(coin_rets_map)
        if n_coins < min_coins:
            continue

        coin_items = sorted(
            [(coin_ts_map[m], m, mean(coin_rets_map[m]), coin_pnls_map[m]) for m in coin_rets_map],
            key=lambda x: x[0],
        )
        coin_rets = [x[2] for x in coin_items]
        coin_pnls = [x[3] for x in coin_items]

        mean_pct = mean(coin_rets)
        sorted_rets = sorted(coin_rets)
        ex1_pct = mean(sorted_rets[:-1]) if len(sorted_rets) > 1 else mean_pct
        ex3_pct = compute_ex3(coin_rets)

        net_usd = sum(coin_pnls)
        sorted_pnls = sorted(coin_pnls)
        net_ex1_usd = sum(sorted_pnls[:-1]) if len(sorted_pnls) > 1 else net_usd
        net_ex3_usd = sum(sorted_pnls[:-3]) if len(sorted_pnls) > 3 else net_usd

        best_trade_pnl = max(t["pnl_usd"] for t in ts)
        best_trade_share = (best_trade_pnl / net_usd) if net_usd > 0 else 0.0
        top3_pnl = sum(sorted_pnls[-3:]) if len(sorted_pnls) >= 3 else sum(sorted_pnls)
        top3_share = (top3_pnl / net_usd) if net_usd > 0 else 0.0
        lottery_flag = (net_usd > 0) and (best_trade_pnl > 0.5 * net_usd)

        mid = len(coin_rets) // 2
        half1_pct = mean(coin_rets[:mid]) if mid > 0 else mean_pct
        half2_pct = mean(coin_rets[mid:]) if len(coin_rets) > mid else mean_pct

        all_days = sorted(day_coin_rets.keys())
        full_days = [d for d in all_days if d not in PARTIAL_DAYS]
        eval_days = full_days if full_days else all_days
        days_alive = len(all_days)
        days_total = len(eval_days)
        days_pos = 0
        for d in eval_days:
            d_rets = [mean(v) for v in day_coin_rets[d].values()]
            if mean(d_rets) > 0:
                days_pos += 1
        days_pos_pct = (days_pos / days_total * 100.0) if days_total > 0 else 0.0

        win_pct = (sum(1 for r in coin_rets if r > 0) / n_coins) * 100.0

        if rnd_bot_means:
            below = sum(1 for x in rnd_bot_means if x <= mean_pct)
            pctl = (below / len(rnd_bot_means)) * 100.0
        else:
            pctl = 50.0

        robust = (
            ex3_pct > 0
            and half1_pct > 0
            and half2_pct > 0
            and days_pos_pct >= 60.0
            and days_alive >= 3
        )

        # Candidate check (Task 2 criteria) on ex3 series
        ex3_series = sorted_rets[:-3] if len(sorted_rets) > 3 else sorted_rets
        ci_lo, _ = bootstrap_ci(ex3_series, n=300)
        t_vs_rnd = welch_t(ex3_series, rnd_base_rets)
        candidate = (
            fam != "random"
            and n_coins >= 100
            and days_alive >= 5
            and ex3_pct >= 1.0
            and (not math.isnan(ci_lo) and ci_lo > 0.0)
            and t_vs_rnd > 2.0
            and days_pos_pct >= 60.0
        )

        rows.append({
            "bot": bot,
            "family": fam,
            "safe": int(safe),
            "coins": n_coins,
            "trades": len(ts),
            "days_alive": days_alive,
            "mean_pct": mean_pct,
            "ex1_pct": ex1_pct,
            "ex3_pct": ex3_pct,
            "top3_share": top3_share,
            "best_trade_share": best_trade_share,
            "lottery_flag": int(lottery_flag),
            "half1_pct": half1_pct,
            "half2_pct": half2_pct,
            "days_pos": days_pos,
            "days_total": days_total,
            "days_pos_pct": days_pos_pct,
            "win_pct": win_pct,
            "net_usd": net_usd,
            "net_ex1_usd": net_ex1_usd,
            "net_ex3_usd": net_ex3_usd,
            "pctl_vs_random": pctl,
            "robust": int(robust),
            "candidate": int(candidate),
            "_mints": set(coin_rets_map.keys()),
        })

    rows.sort(key=lambda r: r["ex3_pct"], reverse=True)
    assign_clone_clusters(rows)
    return rows, rnd_base_mean, len(rnd_base_rets)


def write_csv(rows, out_path: str):
    fields = [
        "bot", "family", "safe", "coins", "trades", "days_alive",
        "mean_pct", "ex1_pct", "ex3_pct", "top3_share", "best_trade_share",
        "lottery_flag", "half1_pct", "half2_pct", "days_pos", "days_total",
        "days_pos_pct", "win_pct", "net_usd", "net_ex1_usd", "net_ex3_usd",
        "pctl_vs_random", "clone_cluster", "cluster_rep", "robust",
    ]
    with open(out_path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for r in rows:
            out_r = {k: r[k] for k in fields}
            for k in ("mean_pct", "ex1_pct", "ex3_pct", "half1_pct", "half2_pct", "days_pos_pct", "win_pct", "pctl_vs_random"):
                out_r[k] = f"{out_r[k]:.2f}"
            for k in ("top3_share", "best_trade_share", "net_usd", "net_ex1_usd", "net_ex3_usd"):
                out_r[k] = f"{out_r[k]:.3f}"
            out_r["cluster_rep"] = int(out_r["cluster_rep"])
            w.writerow(out_r)


def main():
    ap = argparse.ArgumentParser(description="MEMEBOT daily scoreboard")
    ap.add_argument("csv_path", help="Path to pump3/trades2.csv")
    ap.add_argument("--min-coins", type=int, default=60)
    ap.add_argument("--out", default="scoreboard", help="Output directory")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    trades = load_trades(args.csv_path)
    now_str = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")

    if not trades:
        rep_path = os.path.join(args.out, "report.txt")
        with open(rep_path, "w", encoding="utf-8") as f:
            f.write(f"MEMEBOT SCOREBOARD {now_str}\nNo clean trades found after 2026-11-27 14:27 UTC.\nVERDICT: No edge yet\n")
        print("No clean trades found.")
        return

    rows, rnd_mean, rnd_coins = analyze_bots(trades, args.min_coins)
    write_csv(rows, os.path.join(args.out, "scoreboard.csv"))

    stability = compute_rank_stability(trades)
    conc = compute_daily_top10_concentration(trades)
    res5 = evaluate_walkforward(trades, n_bots=5, min_coins_select=min(20, args.min_coins))
    res10 = evaluate_walkforward(trades, n_bots=10, min_coins_select=min(20, args.min_coins))

    all_mints = len({t["mint"] for t in trades})
    all_bots = len({t["bot"] for t in trades})
    days = sorted({t["day"] for t in trades})
    date_span = f"{days[0]} .. {days[-1]}" if days else "-"

    candidates = [r for r in rows if r["candidate"]]
    robust_list = [r for r in rows if r["robust"] and r["family"] != "random"]

    if candidates:
        verdict = f"Candidate: {candidates[0]['bot']} (ex3 {candidates[0]['ex3_pct']:+.1f}%)"
    else:
        verdict = "No edge yet"

    L = [
        f"MEMEBOT SCOREBOARD | {now_str} | {date_span} ({len(days)}d, partial: 2026-11-27, 2026-11-28)",
        f"clean trades {len(trades)} | coins {all_mints} | bots {all_bots} (>= {args.min_coins} coins: {len(rows)}) | random baseline {rnd_mean:+.2f}%/coin ({rnd_coins} coins)",
        f"VERDICT: {verdict}",
        "",
        "RANK STABILITY (day-to-day Spearman corr & Top-25 overlap)",
    ]
    if stability:
        for s in stability[-7:]:
            tag = " [partial]" if s["partial"] else ""
            c_str = f"{s['corr']:+.2f}" if s["corr"] is not None else "n/a"
            L.append(f"  {s['pair']}{tag}: corr {c_str} | top25 overlap {s['top25_overlap']}/25")
    else:
        L.append("  need >=2 days")

    L.extend(["", "DAILY TOP-10 CONCENTRATION (distinct coins producing top-10 bots' profit)"])
    for c in conc[-7:]:
        tag = " [partial]" if c["partial"] else ""
        L.append(f"  {c['day']}{tag}: top10 net ${c['top10_net']:+.1f} | {c['distinct_pos_coins']} winning coins ({c['coins_for_80pct']} coins = 80% of gains)")

    decloned = [r for r in rows if r["cluster_rep"] and r["family"] != "random"]
    L.extend(["", f"TOP 15 DE-CLONED BOTS by ex3 (min {args.min_coins} coins)"])
    L.append("  bot                         coins d  ex3%  mean%   net$   ex1$   ex3$ win% d+%  pctl flags")
    for r in decloned[:15]:
        flags = []
        if r["robust"]:
            flags.append("ROBUST")
        if r["candidate"]:
            flags.append("CAND")
        if r["lottery_flag"]:
            flags.append("LOTTERY>50%")
        L.append(
            f"  {r['bot'][:27].ljust(27)} {r['coins']:5d} {r['days_alive']:2d} "
            f"{r['ex3_pct']:+5.1f} {r['mean_pct']:+6.1f} {r['net_usd']:+6.0f} {r['net_ex1_usd']:+6.0f} {r['net_ex3_usd']:+6.0f} "
            f"{r['win_pct']:4.0f} {r['days_pos_pct']:3.0f} {r['pctl_vs_random']:4.0f} {' '.join(flags)}"
        )

    L.extend(["", f"ROBUST BOTS ({len(robust_list)}): " + (", ".join(r["bot"] for r in robust_list[:10]) if robust_list else "None")])
    L.extend(["", format_group_report(res5, res10)])

    # Task 7: Evaluate frozen S1 rules on newest day of live pump3/rec/ if available
    root_dir = os.path.dirname(os.path.abspath(__file__))
    frozen_lib = os.path.join(root_dir, "miner", "evo_library_s1_train.json")
    live_rec = os.path.join(root_dir, "pump3", "rec")
    if os.path.exists(frozen_lib) and os.path.isdir(live_rec):
        try:
            import json
            from ext.eval_frozen_rules import eval_rule_on_samples, extract_samples, load_rec_coins
            with open(frozen_lib, "r", encoding="utf-8") as jf:
                rules = [r for r in json.load(jf) if r.get("status") != "dead"][:5]
            newest_day = days[-1] if days else dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
            next_day = (dt.datetime.strptime(newest_day, "%Y-%m-%d") + dt.timedelta(days=1)).strftime("%Y-%m-%d")
            live_coins, live_glob = load_rec_coins(live_rec, newest_day, next_day)
            live_samples = extract_samples(live_coins, live_glob)
            L.extend(["", f"FROZEN S1 RULES ON LIVE ({newest_day}, {len(live_coins)} coins)"])
            if not rules or not live_samples:
                L.append("  no active frozen rules or live samples for newest day")
            else:
                for r in rules:
                    res = eval_rule_on_samples(r, live_samples)
                    hist_m = r.get("fwdMean", r.get("holdMean", 0.0)) * 100.0
                    agree = "AGREE" if (res["n"] >= 5 and (res["mean"] > 0) == (hist_m > 0)) else "DIVERGE/LOW_N"
                    L.append(f"  {r['trig']} + {len(r['conds'])}c -> ex{r['exit']}: live {res['mean']:+.1f}% ({res['n']}c) vs hist {hist_m:+.1f}% [{agree}]")
        except Exception as exc:
            L.extend(["", f"FROZEN S1 RULES ON LIVE: skipped ({exc})"])

    L.extend(["", "GATE: Paper only. Live test ($20-50) ONLY if TRUSTED or 14d walk-forward group >=60% beat rate."])

    report_text = "\n".join(L) + "\n"
    with open(os.path.join(args.out, "report.txt"), "w", encoding="utf-8") as f:
        f.write(report_text)
    print(report_text)


if __name__ == "__main__":
    main()

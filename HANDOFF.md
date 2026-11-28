# MEMEBOT — HANDOFF (for Cursor / any AI continuing this work)

Written 2026-11-27 by Claude (Opus 5.5) before the owner's Claude subscription ended.
**Everything is PAPER trading (fake money). No real money, no wallet, no private keys exist anywhere in this project.**

## 0. Rules from the owner (follow them)
- Paper first. Real money only after strategies are TRUSTED by the judge (section 5), then a tiny real test ($20–50) to compare real vs paper.
- In real trading run only a FEW bots (many bots on the same coin move price against each other).
- Results must be measured per COIN / per SIGNAL, never per bot (hundreds of near-identical bots take the same trade).
- Always compare against random bots. A strategy must win in several separate time windows before it is trusted.
- No freezing of "winners" (it was removed: with ~800 bots, ~40 beat luck every hour by chance).
- Never touch the owner's other projects on the VPS (tfc-api, tfc-api-next, anything TFC/Kenshido).
- The owner likes answers framed as "if you invest $1000 → you get $X", short and honest.

## 1. Where things are
- **VPS**: Contabo `root@62.171.159.136` (SSH key auth from owner's PC). Code + data in `/root/memebot/`. Process manager: **pm2** (`pm2 ls`, `pm2 logs <name>`, `pm2 restart <name>`). pm2 systemd startup is enabled → survives reboot.
- SSH note: sshd drops rapid repeated connections — retry after ~15 s, use one connection per batch of commands.
- **Local copy of code**: `C:\Users\hp\memebot\` on the owner's Windows PC (same files; VPS has the data).
- Secrets (never print/commit): Helius free API key in `/root/memebot/pump3/.env` (`HELIUS_KEY=`), Telegram token in `/root/memebot/tg/.env` (`TG_TOKEN=`).

## 2. Running processes (pm2 names)
| pm2 name | file | what |
|---|---|---|
| mb-arena3 | pump3/arena3.js | **Main pump.fun paper arena v3 (realistic costs), ~870 bots** |
| mb-judge-v3 | judge.js | stats judge for arena3 → `pump3/judge.txt` (1 h windows) |
| mb-postgrad | postgrad/postgrad.js | **Post-graduation (PumpSwap) arena, holds hours–days, 64 bots** |
| mb-judge-pg | judge.js | judge for postgrad → `postgrad/judge.txt` (6 h windows) |
| mb-pump750 | pump2/pumpbots2.js | arena v2 (cheap cost model, $2 trades) — comparison only, NOT realistic, no persistence |
| mb-champion | champion.js | Binance 4h trend-following paper books (best long-term backtest) |
| mb2-btc4h / mb2-meme4h | bt2.js live | v2 engine live (long/short, regime filter) |
| mb-5m / mb-1h | live-*/bot.js | first Binance meme-coin bots (v1) |
| mb-dex | dex/dex.js | DexScreener polling paper bot (old, superseded by arena3) |
| mb-smc | smc.js live | ICT/SMC/SK mechanical strategies paper (backtest: no edge) |
| mb-tg | tg/tgbot.js | Telegram button panel @memeccvpsbot (first /start = owner) |
| mb-gradml | ml/loop.sh | hourly graduation-ML walk-forward report |
| mb-pumpminer | miner/loop.sh | pump.fun combo-rule miner every 3 h |
| mb-pumpevo | miner/evoloop.sh | evolving rule researcher every 2 h (library + forward test) |
| mb-gapscan | arb/gapscan.js | live cross-exchange price-gap scanner |
| mb-cexdex | arb/cexdex.js | Binance<->Solana DEX (Jupiter) arbitrage listener |
| mb-minerlive | miner/minerlive.js | mined Binance rules live paper (+ hedged) |
| mb-fundlive | arb/fundlive.js | funding-gap arbitrage live paper |
| mb-pump100 | pump/pumpbots.js | STOPPED (v1 arena, superseded) |

## 3. Pump.fun arena v3 — how it works (pump3/arena3.js)
- **Data**: free Solana public RPC websocket `wss://api.mainnet-beta.solana.com`, `logsSubscribe` mentions pump program `6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P`, commitment `processed`. 2 redundant sockets, dedupe by signature. Helius free key = hot standby only (opens when both public sockets are down; daily budget 30k msgs; free plan drops full stream after seconds).
- Only free WS that supports logsSubscribe: api.mainnet-beta (publicnode/drpc/ankr/blast/getblock fail or need paid plan). Feed lag ≈ 1 slot.
- **Decoding** Anchor events from `Program data:` lines: TradeEvent (mint 8..40, sol 40, token 48, isBuy 56, user 57..89, vSol 97, vTok 105, realSol 113), CreateEvent (name, symbol, uri strings, then mint, bonding curve, user), CompleteEvent (mint 40..72).
- ⚠️ **CRITICAL BUG FOUND & FIXED (12:06 UTC 2026-11-27)**: ~48% of decoded TradeEvents were FAKE: (a) other programs emit an event with the same name/discriminator inside the same tx; (b) pump.fun now has non-SOL quote-mint curves (SellV2/SellV3, GetFeesWithQuoteMint) whose "vSol" is another unit. Fixes: track the program invoke stack (`Program X invoke [n]` / `success`) and only accept `Program data` while the top frame is the pump program; accept TradeEvent only if `vSol - realSol == 30 SOL` (±0.1). All results before the fix are contaminated (archived as `trades_contaminated.csv`, `rec_contaminated/`). **Always sanity-check top trades for impossible gains.**
- ⚠️ **SECOND DATA BUG (fixed 14:27 UTC)**: ~16% of trade events that pass the program + SOL-curve checks still belong to a DIFFERENT price series for the same mint (two interleaved curves, impossible slot jumps). Fix = pump3/consistency.js: a trade must move vSol by ~its own SOL amount from the previous REAL state (series that starts at creation); other series are rejected; resync after 60 s if we clearly missed events. Applied in arena3 (before recording), ml/gradml.js and pump3/latency.js. Arena3 money reset again at 14:27 UTC (strategies kept). Results between 12:06 and 14:27 are partly contaminated (trades2_contaminated_series.csv).
- **Execution model (realistic)**: decision at event → order lands `tip + 1` slot (fast lane: snipers/serial_dev/narrative) or `tip + 2` (normal); filled at curve state after ALL trades in the landing slot (we are last = conservative). Slippage tolerance 30% fast / 15% normal → fail but pay base+priority. 4% random landing failure. Costs per tx: base 0.000005 + priority 0.0003/0.0001 + Jito tip 0.001/0.0001 SOL. Pump.fun fee 1.25% per side (0.95 protocol + 0.30 creator, flat since May 2025). ATA rent 0.00203928 SOL locked per coin, refunded on sell. Graduated-coin sell haircut 3%. $100 bankroll per bot, $10 per trade, max 3 open.
- **Families**: sniper, serial_dev, antirug, momentum, volaccel, whale_copy, consensus, smart_exit, bigbuy, dumpbounce, graduation, dip, narrative, topvol, session, meta, holder_growth, dev_holding, regime_mom, random (100; odd-index randoms use the safety filter = A/B test).
- **Safety filters** (`risky(t)`, applied to all non-random bots): rugdev (creator dumped ≥90% within 10 min on a previous coin), bundle (≥3 non-dev buys in launch slot), devbag (>15% supply), dumpers (wallets that buy in first 60 s and dump within 5 min ≥3 times: ≥3 such holders or >15% supply), top10 >60% supply. Judge measures whether the filter helps.
- **Evolution** hourly: only bots that are statistically bad (≥20 coins, per-coin t < −2) or dead get replaced by mutations of family elites. Random bots never change.
- **Persistence**: `pump3/state.json` every 60 s + on SIGINT/SIGTERM (pm2 kill-timeout 15 s), restored on boot. One-time money reset: create file `pump3/RESET_MONEY` then restart (keeps strategies).
- **Recording for ML**: every validated event → `pump3/rec/YYYY-MM-DDTHH.jsonl.gz` (lines: `[ts, slot, events[]]`). Graduations → `pump3/grads.jsonl`.
- Trade log: `pump3/trades2.csv` = `time,entry,mint,bot,family,safe,risk,token,why,ret%,pnl$,holdSec`.

## 4. Post-graduation arena (postgrad/postgrad.js)
- Universe = every graduation seen by arena3 (unbiased, includes dead coins), tracked 72 h. Prices from DexScreener `/tokens/v1/solana/<30 mints>` every 60 s (choose pumpswap pair).
- Fill at NEXT poll (~60 s delay). PumpSwap tiered fee: 1.25% below 420 SOL mcap, then creator part falls log-linearly from 0.95% to 0.05% at 98,240 SOL, + 0.25% (LP 0.20 + protocol 0.05) → 0.30% floor. Price impact = size / (liquidity/2). Tx ≈ 0.000205 SOL + ATA rent.
- Families: grad_buy, grad_momo, survivor, dip, ath_break, liq_growth, random (10 filtered / 10 not).
- Price snapshots saved: `postgrad/series/<mint>.jsonl` = `[t, price, liqUsd, mcap, volH1, chgH1, buysH1, sellsH1]` → ML dataset. State: `postgrad/state.json`.

## 5. Judge (judge.js) — the only numbers to trust
`node judge.js <trades2.csv> <windowHours> <out.txt> <loopMin>`. Unit = coin (avg return of a strategy on one coin). Reports mean per coin, bootstrap 95% CI, Welch t vs random (unfiltered) per coin, positive windows. **TRUSTED** = ≥30 coins AND mean ≥ +2%/coin after costs (MIN_EDGE env) AND CI low>0 AND t vs random>2 AND ≥3 windows with ≥75% positive AND survives Benjamini-Hochberg (5%) across all families+bots judged (so more data/more bots cannot create fake winners). Also a SAFETY FILTER TEST (random filtered vs unfiltered; risky vs clean entries).

## 6. What we learned (evidence, with $1000 framing)
- Binance majors, 8-year walk-forward (research.js): 4h Donchian breakout + regime filter ≈ 58% CAGR, maxDD 31% (hold: 42%/83%). 4h EMA20/50 long-short ≈ 71–82% CAGR backtest. 2025–2026 were losing/flat years. Time-of-day / weekday / turn-of-month gating adds nothing after fees. → champion.js runs these.
- Short timeframes (≤1h) lose to fees unless maker fees ~0.04%/side.
- Funding-rate carry (fundbt.js, 1 y real history): −2% to +3%/yr after costs. The old "92% APY" was a snapshot illusion.
- ICT/SMC/SK mechanical (smc.js, 3 y, 15m, crypto + PAXG gold + EURUSDT): gross edge ≈ 0R; all lose after fees. Best: ICT silver bullet on gold/EUR ≈ breakeven.
- Pump.fun (clean data, real costs): almost every family negative. Momentum is profitable only with the cheap v2 cost model (→ costs/latency kill it). bigbuy looked positive but driven by ONE coin. dumpbounce 93% win = 14 trades on 2 coins (meaningless). Consensus "winner" was an artifact of the data bug.
- External evidence: Bitquery — creators' bundles made ≥$579M vs snipers $31.5M; Turkawka — 56/56 versions of a viral sniper recipe lost; arXiv 2601.08641 — copy-traders are baited.

## 6b. SPEED TEST (pump3/latency.js, real costs, buy every new coin) — re-run with consistency filter on 242 launches: FIRST in launch block +22..+31%, everything later -3..-9% (conclusion unchanged)
- FIRST in launch block (right after the creator's own buy): +20% to +30% per coin ($1000 -> ~$1200-1300).
- LAST in the same launch block: -4% to -8%. +1, +2, +10 blocks: about the same (-5% to -10%).
- => The money is not lost between 0.4 s and 4 s; it is captured INSIDE the launch block by whoever is ordered first = the creator's own bundle (Solana has no public mempool; outsiders cannot see the create before it executes). Free speed tools (Jito ShredStream with approval, direct send) get you at best "last in launch block" which still loses. Matches Bitquery: creator bundles made >=18x what snipers made.
- Being the creator who bundle-buys and sells to followers = profiting from buyers' losses (pump-and-dump). Owner was told this will not be built.
- Re-run on more data: `node pump3/latency.js 73` (needs pump3/rec/*.gz). Sample was small (72 launches).

## 6c. GRADUATION ML (ml/gradml.js, pm2 mb-gradml hourly -> ml/gradml_15.txt, ml/gradml_30.txt)
- Decision point: coin first reaches 15 (or 30) SOL raised. Features known at that moment only (holders, top10, dev hold/sold, bundles, 60s flow, buyers, speed, creator history...).
- Outcome = REAL trade: buy $10 2 slots later with costs, sell at graduation(-3%) / -40% / 60 min.
- Models: ALWAYS YES, ALWAYS NO, RANDOM 50%, simple rule, logistic x2, tree x2, forest x2, kNN, naive Bayes. Walk-forward 6 time blocks; threshold chosen on train only. Owner asked for many models + dumb baselines.
- First run (70 coins, 3 grads): ALWAYS YES -32%/coin. After the consistency filter (71 coins, 4 grads): ALWAYS YES -29%, every model negative; the earlier kNN +14% was fake. Needs days of data.

## 6d. SHORT THE HYPE (hl/hlshort.js, Hyperliquid perps, results hl/hlshort.txt on VPS)
- 115 coins with 4h data from listing day (42 delisted incl.), 96 rule variants, real hourly funding, taker 0.045% + 0.2% slip/side, 1x.
- Best: short 14 days after listing, hold 30 d, take profit at -50%, NO stop: +8.9%/coin, 95% CI [+0.8, +17.2], 67% win, worst -100% (a coin doubling wipes the position). $1000 over 100 listings -> ~$1089.
- BUT: 1st half of history -0.9%, 2nd half +18.7% (edge appeared in the 2025-26 bear market). Shorting at a RANDOM day 15-60 after listing did even better (+14.1%) -> it is "new listings drift down in a bear market", not special post-hype timing. Long mirror: -1.8%. Stops hurt (squeezes stop you out before the fall). Not proven; regime-dependent; best-of-96.

## 6e. COMBO MINER (miner/miner.js -> miner/miner.txt on VPS) — our own "X+Y+Z+K" rules
- 16 Binance coins, 4h bars 2018-2026, 40 conditions, all combos of 1-3 + beam to 4, long/short, holds 12h/24h/72h, 0.1%/side. Discovery 2018-23 (t>=4.5), validation 2024, pure final exam 2025-26 (selection uses 2018-2024 only). Stats clustered per market moment (signals fire on many coins at once). Scrambled-return null finds 0 rules.
- PURE final exam: 12h holds: 39% of chosen rules positive, avg -0.07%/trade (fail). 24h holds: 86% positive, avg +0.43%/trade, +0.99% vs buy-anything. 72h: 48% positive, +1.41% vs buy-anything.
- Surviving theme = momentum in a BTC bull regime (coin above EMA50/200, RSI>70 or 4h up >3%, BTC > EMA200), hold 24h. Best 24h rules ~ +1.1%/trade in 2025-26 but per-moment t only ~1. They pick BETTER coins than average (relative edge ~+1%), absolute profit small in the 2025-26 bear market.
- Next idea: hedged version (long signal coin + short BTC/basket same size) to keep the relative edge; needs its own backtest. An earlier "crash bounce" winner disappeared once selection stopped peeking at 2025-26 (lesson: never use the final-exam period to choose).

## 6f. PUMP.FUN COMBO MINER (miner/pumpminer.js, pm2 mb-pumpminer every 3 h -> miner/pumpminer.txt, Telegram 🤖 button)
- Moments: age 20s/60s/3m/10m, raised 5/15/30 SOL. ~30 conditions (holders, top10, dev hold/sold, bundles, 30s buyers, 60s flow, drawdown, big buys, speed, creator history, session, global activity). Combos 1-3, exits hold 1m/5m/15m TP+50 SL-30. Unit = coin, real costs, consistency-filtered data. Time split 50/25/25 (discover/validate/FINAL EXAM), shuffled-outcome null.
- First run (351 coins, 2.5 h): 0 rules found (real and shuffled). Buy-every-coin baseline -3..-7%/coin. Needs >= 2-3 days of data (~3000+ coins/day).

## 6g. EVOLVING RESEARCHER (miner/pumpevo.js, pm2 mb-pumpevo every 2 h -> miner/pumpevo.txt, library miner/evo_library.json, Telegram 🤖)
- Genetic search: rule = trigger (age 15s/60s/3m/10m, raised 5/15/30, whale buy>=2 SOL, big sell>=1 SOL, new high, drawdown 30%, dev sells) + up to 4 conditions on ~30 continuous features (quantile thresholds) + exit (hold 30s/1m/3m/10m, TP+50/SL-30, trail 25%). Pop 400 x 40 gens, fitness = per-coin t-stat - complexity penalty, >=25 coins.
- Admission: beat the best rule evolved on SHUFFLED outcomes (luck bar), fitness>=2, positive on newest-20% holdout. Library persists; next run seeds from it (gets smarter).
- Honest status uses ONLY coins created after the rule was found: promising (>=20 future coins, avg>0), TRUSTED (>=60, t>=2), dead.
- First run 360 coins: luck bar 1.92, 0 admitted. Baseline buy every coin at 60s hold 1m = -6.9%.

## 6h. ARBITRAGE (arb/)
- fundgap.js: cross-exchange FUNDING gap, 80 coins on Binance+Bybit+Hyperliquid perps, 1 year, delta-neutral (short high-funding perp, long low-funding perp), 4 taker legs + slippage. Base (top 5, 3-day lookback): +5.6%/yr, max DD 7.8%, Sharpe ~5.5; 2x leverage: +11.4%/yr, DD 15%. Smooth (~1%/month) but small; Nov-2026 month +12% looks like an outlier. Entry price gaps between exchanges not modeled.
- gapscan.js (pm2 mb-gapscan): live best bid/ask on Binance, Bybit, OKX, Gate, MEXC, KuCoin, Bitget every 10 s; logs gaps net of both taker fees >0.2% (<20%) + duration + top-of-book $ -> arb/gaps.csv, arb/gapscan.txt (Telegram 🔀 Arbitrage). First 20 min: ~970 gaps, but top-of-book only ~$40-230 per gap; biggest (MANTRA, INIT) likely withdrawal/migration issues. Its "$ per day" column is an upper bound, not achievable. Needs inventory on several exchanges.
- cexdex.js (pm2 mb-cexdex): CEX<->DEX listener. Binance spot+perp bookTicker PUSHED via websocket; on any >0.3% Binance move (and every 90 s) pulls REAL executable Jupiter quotes (USDC<->token, $500; re-check $2000 if gap>0.3%). Net of Binance fee 0.1% (perp 0.05%), Jupiter route fees+impact, Solana tx. ~33 tokens (known mints for SOL, JUP, BONK, WIF, JTO, RAY, TRUMP, PENGU, W, POPCAT, BOME, PNUT, GOAT, MOODENG, ORCA, HNT, PYTH, RENDER + Jupiter-verified search). First results: majors -0.01..-0.46% (no gap after costs = pros keep it tight); only wrapped XMR showed +0.3..0.46% that held at $2000 (likely hard to redeem/bridge). Logs arb/cexdex.csv, report arb/cexdex.txt, Telegram 🔀. Speed: limited by Jupiter free rate (~1 quote/s); faster = subscribe to pool accounts (Raydium/Orca/Meteora) via accountSubscribe and price locally.
- Old losing bots stopped 2026-11-27: mb-5m, mb-1h, mb-dex, mb-smc, mb-pump750, mb2-btc4h, mb2-meme4h.

## 6i. ENHANCED LOOKALIKES of what looked profitable (added 2026-11-27 23:16 UTC)
- arena3 family narrative2 (30 bots): only FRESH hot words (hot within 30/60/120 min), optional first-copy-only (no other coin with that word in last 10 min), wait for 3/5/10 real buyers within first 30/60 s, lottery-style exits (tp 5-10x / sl 50%, or tp1.3/sl20% 30 s). Analysis: old narrative profit = lottery (90% small time-exit losses -2.6%, few TP hits FARM/NF/WINTER/LAZARUS).
- arena3 family grad15 (30 bots): buy when raised crosses 10/15/20 SOL AND holders>=15/25/40 AND top10<=25/30/35%; exits sell at 40/60/85 SOL raised (new X.sellSol), graduation, tp/sl, trail. From the ML rule (+6.5%/coin) and ALWAYS-YES at 15 SOL (+3%).
- miner/minerlive.js (pm2 mb-minerlive): mined Binance rules R1-R3 live paper, hold 24h, plus HEDGED versions (long coin + short BTC). Rules only fire when BTC > EMA200 (currently bear -> waiting).
- arb/fundlive.js (pm2 mb-fundlive): live paper funding-gap, current rates hourly from Binance/Bybit/Hyperliquid, top 5 spreads, spreads >2.4%/day SKIPPED (delisting/squeeze danger, e.g. ACE 46%/day, BLUR 26%/day). Telegram: 🏆 shows minerlive, 🔀 shows fundlive.

## 6j. 2026-11-28 notes
- OUTAGE: arena3 feed died 23:42 UTC -> 11:43 UTC (reconnect loop stuck; Helius standby budget 30k/day exhausted). Fixed: watchdog in arena3 (no data 2 min -> save state + exit -> pm2 restarts) and Telegram alert when arena.txt shows feeds 0/x or is stale. Data 23:42-11:43 missing.
- cexdex: TRUMP gaps up to 2.66% (2.39% still at $2000) clustered 05:00-07:00 UTC, both directions, but Binance price age was ~4.6 s at those moments -> likely stale websocket price, verify with fresh (<1 s) prices before trusting. AI ticker 19.9% gaps in gapscan = different tokens with the same ticker (fake).
- fundlive first 12 h: $1000 -> $990 (funding +$2.9, costs -$12.5): rotates too often; needs longer holding / higher enter threshold.
- pumpevo library: 128 candidates, best family "raised15 + top1<=17.7% + bundled>=2 -> TP+50/SL-30" train +13%, holdout +24.5% (awaiting future coins).

## 6k. FREE HISTORICAL DATA (2026-11-28)
- Source: github.com/wahazzin/memecoin-trader daily releases (public pump.fun recorder, same logsSubscribe approach): 53 days 2026-10-07 -> 2026-11-28, 1230 hourly tars, ~25 GB. Parquet: trades (ts, mint, user, buy, sol, tok, vsol, vtok, fees, venue pump/pumpswap, pool, slot, sig, price), creates (creator, name, symbol), events (migration).
- ext/import_wahazzin.py (VPS venv with pyarrow: /root/memebot/venv) downloads each hour, dedupes (sig+mint+amounts), writes pump3/rec_ext/<hour>.jsonl.gz in our rec format (mint/user as base58 strings, realSol = vSol-30 SOL assumed) and PumpSwap trades to pump3/rec_ext_amm/. Resumable via rec_ext/_done.txt. ~120k curve trades + ~1.5-2.5k creates per hour (4-5x our recorder).
- Caveats: no realSol/quote-mint column -> non-SOL-quote curves cannot be filtered by the 30-SOL invariant (consistency filter still applies); events sorted by second+slot (no tx_index) so some same-slot reorders get rejected.
- Researchers accept REC=<dir> FROM=<YYYY-MM-DD..> TO=<..> TAG=<suffix> (pumpevo, pumpminer, latency). Use node --max-old-space-size=8000 and a few days at a time (all 53 days do not fit in memory).
- Validation: speed test on 10,979 October launches = same pattern as ours (first-in-block +17..35%, everything later -5..-10%).
- Other free sources found: avasis-ai/pumpfun-launch-data (7,430 launch summaries, 37 cols, labels), MELT dataset github.com/git-disl/MELT (41k migrated tokens Dec 2024-Mar 2025, 218M tx, risk labels), Kombucho/memecoin-gamble-research (4,293 call backtests), jwrlong/solbot-data (schema only, files not public).

## 7. Next steps (in order)
1. Let arena3 + postgrad run days. Read the JUDGE, not the $ totals. Need ≥3 h (arena3) / ≥18 h (postgrad) before TRUSTED is even possible.
2. Check SAFETY FILTER TEST: if filtered randoms beat unfiltered (t>2), the filter works; if `bundle` blocks good coins, loosen it (currently blocks a lot).
3. ML (after ≥24–72 h of clean recordings): per-coin features at time T (age, holders, top10 share, unique buyers 30/60 s, buy/sell SOL ratio, dev holding %, bundled count, dumper holders, creator history, global activity) → label = return over next 10 min after realistic costs. Train on earlier days, test on later days (walk-forward). Use only if out-of-sample expected net return > ~4% per trade. For post-grad use `series/` with labels over 1–24 h.
4. Before real money: tiny live test ($20–50) of the 1–2 best judged strategies with a dedicated wallet; compare real fills vs paper. Never put private keys in code or chat; use env files with chmod 600.
5. Upgrades worth paying for only if paper proves an edge: Helius Developer (~$49/mo) for a faster, stable feed and sending.

## 8. Handy commands
```
ssh root@62.171.159.136 "cd /root/memebot; cat pump3/judge.txt; cat postgrad/judge.txt"
ssh root@62.171.159.136 "pm2 ls"
ssh root@62.171.159.136 "pm2 logs mb-arena3 --lines 50"
ssh root@62.171.159.136 "tail -20 /root/memebot/pump3/events.log"
```
Deploy a code change: edit locally → `cat file | ssh root@62.171.159.136 'cat > /root/memebot/<path>'` → `pm2 restart <name>` (state restores automatically for arena3/postgrad).

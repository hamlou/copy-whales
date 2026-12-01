# MEMEBOT — External Data Sources & Licences

**Paper trading only.** Never redistribute raw rows from academic/third-party samples.

## S1 — Wahazzin Public Recorder (`pump3/rec_ext`, `pump3/rec_ext_amm`)
- **Source**: `github.com/wahazzin/memecoin-trader` (GitHub Releases)
- **Coverage**: 53 days (`2026-10-07` → `2026-11-28`)
- **Importer**: `ext/import_wahazzin.py`
- **Notes**: Stream-recorded data; `realSol` is approximated as `vSol - 30 SOL`. Must be cross-checked against S2 (`2026-10-15`) for recorder drop bias.
- **Role**: Primary long-horizon walk-forward dataset (train / validate / final exam).

## S2 — pumpdata.fun Hugging Face Sample (`ext/pumpdata_20261015`)
- **Source**: `https://huggingface.co/datasets/pumpdatafun/pump-fun-trades-sample`
- **Licence**: **CC BY 4.0** — Attribution: `pumpdatafun/pump-fun-trades-sample` (2026-10-15 chain-ledger sample).
- **Coverage**: 1 full day (`2026-10-15`), ~42.2M trade rows (landed + failed), ~81k mints, read from chain ledger.
- **Importer**: `ext/import_pumpdata.py` → `pump3/rec_pd/`, `pump3/rec_pd_amm/`, `pump3/rec_pd_failed/`.
- **Role**: Ground-truth ledger cross-check for S1 (`2026-10-15`), execution/failure cost-model calibration, and out-of-source rule check (never tune on it).

## S3 — MemeTrans (`ext/MemeTrans`)
- **Source**: `https://github.com/git-disl/MemeTrans` (Paper: `arxiv.org/abs/2602.13480`)
- **Licence**: Academic/research dataset — read `ext/MemeTrans/LICENSE` and `README.md` before use; never redistribute raw rows.
- **Coverage**: ~41k **migrated** pump.fun launches, 200M+ txs with bundle/multi-account traces.
- **Survivorship Rule**: Contains migrated/graduated coins ONLY. Use ONLY for bundle/insider features and a "high-risk launch" classifier; NEVER use for "buy every launch" profit backtests.

## S4 — Bitquery Free Samples
- **Source**: Bitquery public S3 samples (schema/OHLCV reference only).
- **Role**: Schema reference only. Do not build pipelines dependent on paid full history.

## Excluded Paid Sources
- pumpdata.fun full archive, Bitquery Data Store full files, Launchtape daily files (graduated-only), Apify graduated-token list (graduated-only).

#!/usr/bin/env python3
"""
Task 6: MemeTrans (S3) bundle/insider high-risk launch classifier.
SURVIVORSHIP RULE: S3 contains migrated coins ONLY. Never claim profit from it;
use ONLY to evaluate bundle/insider risk features vs arena3's risky(t) filter.
"""

import argparse
import glob
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_S3 = os.path.join(ROOT, "ext", "MemeTrans")


def main():
    ap = argparse.ArgumentParser(description="MemeTrans bundle/insider risk classifier")
    ap.add_argument("--src", default=DEFAULT_S3, help="Path to cloned MemeTrans repo")
    args = ap.parse_args()

    if not os.path.isdir(args.src):
        raise SystemExit(
            f"MemeTrans not found at {args.src}.\n"
            f"Clone it first: git clone https://github.com/git-disl/MemeTrans {args.src}\n"
            f"Read its README and LICENSE before downloading dataset files."
        )

    lic_files = glob.glob(os.path.join(args.src, "LICENSE*"))
    print("License files found:", [os.path.basename(x) for x in lic_files])
    data_files = glob.glob(os.path.join(args.src, "**", "*.parquet"), recursive=True) + glob.glob(os.path.join(args.src, "**", "*.csv"), recursive=True)
    print(f"Data files found in {args.src}: {len(data_files)}")
    if not data_files:
        print("Follow ext/MemeTrans/README.md to download the academic dataset, then re-run.")
        return

    import duckdb
    con = duckdb.connect()
    sample = data_files[0]
    cols = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM '{sample}'").fetchall()]
    print(f"Sample schema ({os.path.basename(sample)}): {cols}")
    print("Note: S3 is migrated-only; evaluate bundle/insider risk labels by time split and compare loss reduction against arena3 risky(t).")


if __name__ == "__main__":
    main()

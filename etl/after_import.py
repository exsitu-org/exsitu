#!/usr/bin/env python3
"""
after_import.py — the place steps every import needs, in order, for every museum.

  1  fixes/correct_place_levels.py    reviewed names → site, country, point
  2  normalize/place_unlabelled.py    country or region named in the museum's own text
  3  normalize/split_origin_places.py "X or Y" → shown at both
  4  normalize/share_points.py        one place, one point ("Japan" at one middle, not three)
  5  refresh_geospatial_views()
  6  audit/audit_countries.py         lists every name still without a country or a point

Then normalize/build_place_aliases.py --apply renews the names search knows; commit its file.

Run it after the steps in docs/ETL.md ("After an import"). From etl/:
  python3 after_import.py                      # dry run of 1–4, then the audit
  python3 after_import.py --apply --backup-dir /path/outside/the/repo
"""
import argparse
import os
import subprocess
import sys
import time

ETL = os.path.dirname(os.path.abspath(__file__))


def run(*args, check=True):
    print(f"\n──── {' '.join(args)}", flush=True)
    done = subprocess.run([sys.executable, *args], cwd=ETL)
    if check and done.returncode:
        sys.exit(f"stopped: {args[0]} failed")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--backup-dir")
    ap.add_argument("--louvre-text", metavar="JSON", help="see fixes/correct_place_levels.py")
    args = ap.parse_args()
    if args.apply and not (args.backup_dir and os.path.isdir(args.backup_dir)):
        ap.error("--apply needs --backup-dir, an existing folder")
    stamp = time.strftime("%Y%m%d-%H%M%S")

    def write(name):
        return ["--apply", "--backup", os.path.join(args.backup_dir, f"{name}-{stamp}.json")] if args.apply else []

    text = ["--louvre-text", args.louvre_text] if args.louvre_text else []
    run("fixes/correct_place_levels.py", *text, *write("place-levels"))
    run("normalize/place_unlabelled.py", *write("place-unlabelled"))
    run("normalize/split_origin_places.py", *(["--apply"] if args.apply else []))
    run("normalize/share_points.py", *write("one-point"))
    if args.apply:
        sys.path.insert(0, ETL)
        from audit.audit_places import get_conn
        conn = get_conn()
        conn.autocommit = True
        conn.cursor().execute("SELECT refresh_geospatial_views()")
        conn.close()
        print("map views refreshed")
    run("audit/audit_countries.py", check=False)


if __name__ == "__main__":
    main()

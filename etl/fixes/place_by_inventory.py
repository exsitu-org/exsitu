#!/usr/bin/env python3
"""
Countries for Ethnologisches Museum records whose place name has none ("Rinconada",
"Yuumani"), or a homonym's (country_from: "Ancón" in Panama, among Peru's numbers), from
the records beside them in the inventory: neighbouring numbers mostly
come from one collection. The desk review (2026-12-24) is in inventory_places.tsv, one
line per record, with its evidence:

  neighbours + GeoNames  the neighbouring numbers name the country, and GeoNames has the
                         name there, near the places those numbers name (right for 98-99 %
                         of the records whose country is known)
  neighbours             at least three quarters of up to 16 neighbours within 200 numbers
                         name the country, and the name was read and fits it
  name                   the name itself, or the record's title, settles it

Names of peoples and languages, and names that fit two countries, are not in the table.
A name without one documented point is drawn on the country's middle. place_name is never
changed; a record that has another country or name by now, or is verified, is skipped.

Run from etl/:
  python3 fixes/place_by_inventory.py                          # dry run
  python3 fixes/place_by_inventory.py --apply --backup old.json
  python3 fixes/place_by_inventory.py --undo old.json
then SELECT refresh_geospatial_views();
"""
import argparse
import csv
import json
import os
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from audit.audit_places import get_conn  # noqa: E402

TABLE = os.path.join(HERE, "inventory_places.tsv")
INSTITUTION = "Ethnologisches Museum"
TAG = "[place-by-inventory] 2026-12-24"
FIELDS = ["place_name_normalized", "city_en", "country_en", "manual_latitude", "manual_longitude", "geocoding_notes"]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--backup")
    ap.add_argument("--undo", metavar="BACKUP")
    args = ap.parse_args()
    if args.apply and not args.backup:
        ap.error("--apply needs --backup")
    conn = get_conn()
    cur = conn.cursor()
    if args.undo:
        with open(args.undo, encoding="utf-8") as f:
            old = json.load(f)
        for row in old:
            cur.execute(f"UPDATE museum_objects SET {', '.join(f'{f} = %s' for f in FIELDS)} "
                        "WHERE id = %s AND source_link = %s AND geocoding_notes LIKE %s",
                        [row[f] for f in FIELDS] + [row["id"], row["source_link"], f"%{TAG}%"])
        conn.commit()
        print(f"restored {len(old)} records")
        return
    with open(TABLE, encoding="utf-8", newline="") as f:
        table = {r["source_link"]: r for r in csv.DictReader(f, delimiter="\t")}
    cur.execute(f"""SELECT id, source_link, BTRIM(COALESCE(NULLIF(BTRIM(place_name_normalized), ''), place_name, '')), {', '.join(FIELDS)}
                    FROM museum_objects m
                    WHERE institution_name = %s AND source_link = ANY(%s)
                      AND COALESCE(review_status, '') <> 'verified'
                      AND NOT EXISTS (SELECT 1 FROM museum_object_origins o WHERE o.object_id = m.id)""",
                (INSTITUTION, list(table)))
    todo = [r for r in cur.fetchall() if r[2] == table[r[1]]["label"] and (r[5] or "").strip() == table[r[1]]["country_from"]]
    print(f"{len(table)} records in the table, {len(todo)} to change")
    for (country, evidence), n in sorted(Counter((f"{r[5] or '-'} → {table[r[1]]['country']}", table[r[1]]["evidence"]) for r in todo).items()):
        print(f"  {n:5d}  {country}  ({evidence})")
    if not args.apply:
        print("Dry run: nothing written.")
        return
    with open(args.backup, "x", encoding="utf-8") as f:
        json.dump([{"id": r[0], "source_link": r[1], **dict(zip(FIELDS, r[3:]))} for r in todo], f, ensure_ascii=False, default=float)
    for r in todo:
        t = table[r[1]]
        was = f"; country_en was '{r[5]}'" if r[5] else ""
        note = f"{TAG} country by {t['evidence']} (numbers beside it: {t['neighbours'] or 'none'}); point: {t['point']}{was}; desk review, not verified"
        cur.execute(f"UPDATE museum_objects SET {', '.join(f'{f} = %s' for f in FIELDS)} WHERE id = %s",
                    (t["site"], t["site"] if r[4] else r[4], t["country"], t["latitude"] or None, t["longitude"] or None,
                     f"{r[8]} | {note}" if r[8] else note, r[0]))
    conn.commit()
    print(f"Wrote {len(todo)} records; old values in {args.backup}. Next: SELECT refresh_geospatial_views();")


if __name__ == "__main__":
    main()

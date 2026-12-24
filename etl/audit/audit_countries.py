#!/usr/bin/env python3
"""
audit_countries.py — every named place has a country and a point. Read-only; run after each import.

  no_country   a place name without a country_en: an ancient name needs its present-day place
               and country ("Al-Shirqat (Assur), Iraq"), a region across borders its entry in
               normalize/region_points.py, "X or Y" its two places (split_origin_places.py)
  no_point     a place name with a country but no coordinates
  contradicts  our country is none of those the museum prints beside the place

Decisions go to fixes/place_levels.tsv (correct_place_levels.py). Records with several places
in museum_object_origins count as placed. Exit code 1 when anything is found, so an import
can stop on it.

Usage (from etl/):
    python3 audit/audit_countries.py [--institution "Musée du Louvre"]
"""
import argparse
import csv
import os
import sys
from collections import Counter, defaultdict

ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ETL)
from normalize.museum_path import contradicts
from normalize.split_origin_places import get_conn

# Texts in the place field that name no place: nothing to locate.
NO_PLACE = {"n/a", "unbekannt", "unknown", "unknown country", "unknown outliers", "unassigned", "origine inconnue",
            "inconnue", "provenance inconnue", "(lieu de provenance)", "(musée de besançon)", "(don darcel 1867)",
            "mvk geografie", "affixe,?", "hebräisch", "überregional", "palast royal", "ergitto", "javai village",
            "nord-ritoco", "affixe,? (lieu d'exécution)", "unassigned, 20th century", "modern cast of 39.40.39a"}
REPORT = os.path.join(ETL, "reports", "audit_countries.csv")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--institution")
    args = ap.parse_args()
    conn = get_conn()
    conn.set_session(readonly=True)
    found = defaultdict(Counter)
    with conn.cursor() as cur:
        cur.execute(
            """SELECT institution_name, COALESCE(place_name_normalized, place_name), place_name, COALESCE(country_en, ''),
                      COALESCE(manual_latitude, latitude) IS NOT NULL, min(source_link), count(*)
               FROM museum_objects m
               WHERE published_at IS NOT NULL AND NULLIF(BTRIM(COALESCE(place_name_normalized, place_name)), '') IS NOT NULL
                 AND lower(BTRIM(COALESCE(place_name_normalized, place_name))) <> ALL(%(no_place)s)
                 AND COALESCE(place_name, '') NOT LIKE '%%date de découverte)'
                 AND (%(inst)s IS NULL OR institution_name = %(inst)s)
                 AND NOT EXISTS (SELECT 1 FROM museum_object_origins o WHERE o.object_id = m.id)
               GROUP BY 1, 2, 3, 4, 5""", {"inst": args.institution, "no_place": list(NO_PLACE)})
        for inst, label, raw, country, point, link, n in cur.fetchall():
            kind = ("no_country" if not country.strip() else "no_point" if not point
                    else "contradicts" if contradicts(raw, country) else None)
            if kind:
                found[kind][(inst, label, raw or "", country, link)] += n
    conn.close()
    os.makedirs(os.path.dirname(REPORT), exist_ok=True)
    with open(REPORT, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["check", "records", "institution", "label", "place_name", "country_en", "example"])
        for kind, rows in found.items():
            for (inst, label, raw, country, link), n in rows.most_common():
                w.writerow([kind, n, inst, label, raw, country, link])
    for kind in ("no_country", "no_point", "contradicts"):
        labels = Counter()
        for (inst, label, _, country, _), n in found[kind].items():
            labels[(inst, label, country)] += n
        print(f"\n== {kind}: {sum(labels.values())} records, {len(labels)} names")
        for (inst, label, country), n in labels.most_common(25):
            print(f"  {n:6d}  {label[:70]}  [{country or '-'}]  {inst}")
    print(f"\nFull list: {REPORT}")
    sys.exit(1 if found else 0)


if __name__ == "__main__":
    main()

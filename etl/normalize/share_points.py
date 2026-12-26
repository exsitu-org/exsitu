#!/usr/bin/env python3
"""
share_points.py — One place, one point: the same place is drawn once, whichever museum holds it.

Museums and geocoders give one place different points: "Japan" lay at two middles of the
country 340 km apart, "Java" at three. The map then draws one place several times.

  1  place_points.tsv    reviewed corrections (2026-12-26): records of one place moved to the
                         point it has elsewhere; records that name a town or province but were
                         filed under the country alone; labels that only mean the country
                         ("Peru (?)" → "Peru?")
  2  country_points.tsv  the one point of each country (or region standing as one). Every
                         record that names only the country goes there, after any import
  3  museum_object_origins, the points of records shown at several places: the same country points

Reported, not changed: records without a label whose own words are not the country's name
(give them a label), and countries missing from country_points.tsv (add a line).

Verified rows are never touched; a point set by hand is never moved. place_name is never
changed. Old values go to geocoding_notes ("[one-point] …") and to the --backup file.

    python3 normalize/share_points.py                    # dry run, rolled back
    python3 normalize/share_points.py --apply --backup /path/outside/the/repo/file.json
    then SELECT refresh_geospatial_views();
"""

import argparse
import csv
import json
import os
import sys
from collections import Counter
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from audit.audit_places import get_conn

TAG = "[one-point]"
OPEN = "o.published_at IS NOT NULL AND COALESCE(o.review_status, '') <> 'verified'"
FREE = f"{OPEN} AND o.manual_latitude IS NULL AND o.manual_longitude IS NULL"
LABEL = "BTRIM(COALESCE(o.place_name_normalized, ''))"
CITY = "BTRIM(COALESCE(o.city_en, ''))"
Q = "' ' || CHR(63)"
# Shown at country level: the label is the country, or label and town are empty and the
# museum's own words are the country's name (place-group.js shows the country for these).
COUNTRY_ONLY = f"""(
    (lower(BTRIM({LABEL}, {Q})) = lower(o.country_en) AND lower(BTRIM({CITY}, {Q})) IN ('', lower(o.country_en)))
    OR ({LABEL} = '' AND lower(BTRIM({CITY}, {Q})) = lower(o.country_en))
    OR ({LABEL} = '' AND {CITY} = '' AND lower(BTRIM(o.place_name, {Q})) = lower(o.country_en)))"""
NEAR = 0.02  # degrees, about 2 km: closer points already read as one
KEYS = ("id", "source_link", "latitude", "longitude", "place_name_normalized", "city_en", "geocoding_notes")


def read(name):
    with open(os.path.join(HERE, name), encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE))


def write(cur, plan, note):
    """plan: a temporary table (id, lat, lon, label, clear_city); label NULL keeps the label."""
    cur.execute(f"SELECT {', '.join('o.' + k for k in KEYS)} FROM museum_objects o JOIN {plan} p USING (id)")
    old = [dict(zip(KEYS, r)) for r in cur.fetchall()]
    cur.execute(
        f"""UPDATE museum_objects o SET
              geocoding_notes = concat_ws(' | ', NULLIF(o.geocoding_notes, ''), %s
                || ' latitude was ' || COALESCE(o.latitude::text, 'NULL')
                || ' longitude was ' || COALESCE(o.longitude::text, 'NULL')
                || CASE WHEN p.label IS NULL THEN '' ELSE
                     ' place_name_normalized was ' || COALESCE(quote_literal(o.place_name_normalized), 'NULL') END
                || CASE WHEN p.clear_city THEN ' city_en was ' || COALESCE(quote_literal(o.city_en), 'NULL') ELSE '' END),
              latitude = COALESCE(p.lat, o.latitude), longitude = COALESCE(p.lon, o.longitude),
              place_name_normalized = COALESCE(p.label, o.place_name_normalized),
              city_en = CASE WHEN p.clear_city THEN NULL ELSE o.city_en END
            FROM {plan} p WHERE o.id = p.id""", (note,))
    return old


def places(cur, note):
    cur.execute("""CREATE TEMP TABLE fix (country text, label text, raw text, la numeric, lo numeric,
                     new_label text, lat double precision, lon double precision)""")
    rows = read("place_points.tsv")
    cur.executemany("INSERT INTO fix VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                    [(r["country"], r["label"], r["place_name"], r["from_latitude"], r["from_longitude"],
                      r["new_label"] or None, r["latitude"] or None, r["longitude"] or None) for r in rows])
    # A point set by hand stays: only the label of such a record is corrected (lat empty in the table).
    cur.execute(
        f"""CREATE TEMP TABLE place_plan AS
            SELECT DISTINCT ON (o.id) o.id, f.lat, f.lon, f.new_label AS label,
                   COALESCE(BTRIM(f.new_label, {Q}) = f.country, false) AS clear_city, f.country
            FROM museum_objects o JOIN fix f
              ON o.country_en = f.country AND {LABEL} = f.label AND left(o.place_name, 160) = f.raw
             AND ROUND(COALESCE(o.manual_latitude, o.latitude)::numeric, 3) = f.la
             AND ROUND(COALESCE(o.manual_longitude, o.longitude)::numeric, 3) = f.lo
            WHERE {OPEN} AND (o.manual_latitude IS NULL OR f.lat IS NULL)
              AND NULLIF(BTRIM(o.precise_place), '') IS NULL
              AND (abs(o.latitude - f.lat) > 1e-9 OR abs(o.longitude - f.lon) > 1e-9
                   OR f.new_label <> COALESCE(o.place_name_normalized, ''))""")
    cur.execute("SELECT country, count(*), count(label) FROM place_plan GROUP BY 1 ORDER BY 2 DESC")
    out = cur.fetchall()
    print(f"places: {sum(r[1] for r in out)} records in {len(out)} countries, {sum(r[2] for r in out)} with a new label")
    return write(cur, "place_plan", note)


def countries(cur, note, verbose):
    cur.execute("CREATE TEMP TABLE centre (country text PRIMARY KEY, lat double precision, lon double precision)")
    cur.executemany("INSERT INTO centre VALUES (%s, %s, %s)",
                    [(r["country"], r["latitude"], r["longitude"]) for r in read("country_points.tsv")])
    cur.execute(
        f"""CREATE TEMP TABLE country_plan AS
            SELECT o.id, c.lat, c.lon, NULL::text AS label, false AS clear_city, c.country, o.place_name,
                   ROUND(o.latitude::numeric, 3) AS la, ROUND(o.longitude::numeric, 3) AS lo
            FROM museum_objects o JOIN centre c ON c.country = o.country_en
            WHERE {FREE} AND o.latitude IS NOT NULL AND {COUNTRY_ONLY}
              AND NULLIF(BTRIM(o.precise_place), '') IS NULL
              AND (abs(o.latitude - c.lat) > {NEAR} OR abs(o.longitude - c.lon) > {NEAR})""")
    cur.execute("SELECT country, la, lo, lat, lon, count(*), min(place_name), max(place_name), count(DISTINCT place_name) FROM country_plan GROUP BY 1,2,3,4,5 ORDER BY 6 DESC")
    out = cur.fetchall()
    print(f"countries: {sum(r[5] for r in out)} records in {len({r[0] for r in out})} countries move to the country's one point")
    by_country = Counter()
    for r in out:
        by_country[r[0]] += r[5]
        if verbose:
            print(f"  {r[5]:>6}  {r[0]} {r[1]}, {r[2]} → {r[3]}, {r[4]}  ({r[8]} wordings: {str(r[6])[:40]} … {str(r[7])[:40]})")
    if not verbose:
        print("  " + ", ".join(f"{c} {n}" for c, n in by_country.most_common(15)) + " …")
    old = write(cur, "country_plan", note)

    cur.execute(
        f"""SELECT m.object_id, m.ordinal, m.latitude, m.longitude, c.lat, c.lon
            FROM museum_object_origins m JOIN centre c ON c.country = m.country_en
            WHERE lower(BTRIM(m.label, {Q})) = lower(m.country_en)
              AND (abs(m.latitude - c.lat) > {NEAR} OR abs(m.longitude - c.lon) > {NEAR})""")
    rows = cur.fetchall()
    cur.execute(
        f"""UPDATE museum_object_origins m SET latitude = c.lat, longitude = c.lon FROM centre c
            WHERE c.country = m.country_en AND lower(BTRIM(m.label, {Q})) = lower(m.country_en)
              AND (abs(m.latitude - c.lat) > {NEAR} OR abs(m.longitude - c.lon) > {NEAR})""")
    print(f"records shown at several places: {len(rows)} country points")
    return old, [dict(zip(("object_id", "ordinal", "latitude", "longitude"), r[:4])) for r in rows]


def left_open(cur):
    cur.execute(
        f"""SELECT o.country_en, count(*) FROM museum_objects o LEFT JOIN centre c ON c.country = o.country_en
            WHERE {FREE} AND o.latitude IS NOT NULL AND c.country IS NULL AND {COUNTRY_ONLY} GROUP BY 1 ORDER BY 2 DESC""")
    missing = cur.fetchall()
    if missing:
        print("not in country_points.tsv: " + ", ".join(f"{c} {n}" for c, n in missing))
    cur.execute(
        f"""SELECT o.country_en, o.place_name, count(*) FROM museum_objects o
            WHERE {OPEN} AND o.latitude IS NOT NULL AND {LABEL} = '' AND {CITY} = ''
              AND lower(BTRIM(o.place_name, {Q})) <> lower(o.country_en) GROUP BY 1, 2 ORDER BY 3 DESC""")
    unnamed = cur.fetchall()
    if unnamed:
        print(f"no label, shown as Unlocated: {sum(r[2] for r in unnamed)} records")
        for r in unnamed[:30]:
            print(f"  {r[2]:>6}  {r[0]}: {r[1]}")
    cur.execute(
        f"""SELECT country_en, count(*) FROM (
              SELECT DISTINCT o.country_en, ROUND(COALESCE(o.manual_latitude, o.latitude)::numeric, 2),
                     ROUND(COALESCE(o.manual_longitude, o.longitude)::numeric, 2)
              FROM museum_objects o WHERE o.published_at IS NOT NULL AND COALESCE(o.manual_latitude, o.latitude) IS NOT NULL
                AND {COUNTRY_ONLY}) x GROUP BY 1 HAVING count(*) > 1 ORDER BY 2 DESC""")
    print("countries still at more than one point (set by hand or verified): "
          + (", ".join(f"{c} {n}" for c, n in cur.fetchall()) or "none"))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--apply", action="store_true")
    p.add_argument("--backup")
    p.add_argument("--verbose", action="store_true", help="every point a country's records leave")
    args = p.parse_args()
    if args.apply and not args.backup:
        p.error("--apply needs --backup")
    note = f"{TAG} {date.today().isoformat()}"
    conn = get_conn()
    try:
        with conn.cursor() as cur:
            first = places(cur, note)
            second, origins = countries(cur, note, args.verbose)
            left_open(cur)
        if args.apply:
            # A record in both lists: its first entry holds the values from before the run.
            with open(args.backup, "x", encoding="utf-8") as f:
                json.dump({"places": first, "countries": second, "origins": origins}, f, ensure_ascii=False, default=str)
            conn.commit()
            print(f"Committed; old values in {args.backup}. SELECT refresh_geospatial_views(); to redraw the map.")
        else:
            conn.rollback()
            print("Dry run — rolled back.")
    except BaseException:
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    main()

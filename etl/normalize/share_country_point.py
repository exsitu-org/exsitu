#!/usr/bin/env python3
"""
share_country_point.py — One point per country for the records that name only the country.

Museums' records that say no more than "Syria" were given different "middle of the country"
points by different geocoders, so the map draws one unlocated place as several. For each
country named with --country, the point most of its country-level records have is kept, and
the records on another such point move to it.

A point counts as a middle point only when at least --min country-level records share it and
no point was set by hand there; other records are not moved. Records on a middle point that
name more ("probably Aleppo or Damascus") have no point of their own and move along.
--place "RAW=LABEL" first gives records whose own text names a town (place_name RAW, exactly)
the point and label that town already has in the country.

Verified rows and hand-set points are never touched; place_name is never changed. Old values
go to geocoding_notes ("[country-point] …") and to the --backup file.

    python3 normalize/share_country_point.py --country Syria --place "Syrie; Damas=Damascus"
    … --apply --backup /path/outside/the/repo/file.json     then refresh_geospatial_views()
"""

import argparse
import json
import os
import sys
from collections import Counter
from datetime import date

ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # etl/
sys.path.insert(0, ETL)
from audit.audit_places import get_conn

TAG = "[country-point]"
FREE = """published_at IS NOT NULL AND COALESCE(review_status, '') <> 'verified'
          AND manual_latitude IS NULL AND manual_longitude IS NULL"""
POINT = "ROUND(latitude::numeric, 3), ROUND(longitude::numeric, 3)"
OLD = """concat_ws(' | ', NULLIF(geocoding_notes, ''), %(note)s || ' latitude was ' || COALESCE(latitude::text, 'NULL')
         || ' longitude was ' || COALESCE(longitude::text, 'NULL')
         || ' place_name_normalized was ' || COALESCE(quote_literal(place_name_normalized), 'NULL'))"""


def named_towns(cur, country, pairs, note, changes):
    for pair in pairs:
        raw, label = pair.split("=", 1)
        cur.execute(
            f"""SELECT latitude, longitude, count(*) FROM museum_objects
                WHERE {FREE} AND country_en = %s AND place_name_normalized = %s AND latitude IS NOT NULL
                GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 1""", (country, label))
        town = cur.fetchone()
        if not town:
            sys.exit(f"{label} has no point in {country}: nothing written")
        cur.execute(
            f"""SELECT id, source_link, latitude, longitude, place_name_normalized, geocoding_notes FROM museum_objects
                WHERE {FREE} AND country_en = %s AND place_name = %s AND place_name_normalized = country_en""", (country, raw))
        rows = cur.fetchall()
        changes += rows
        cur.execute(
            f"""UPDATE museum_objects SET geocoding_notes = {OLD}, latitude = %(lat)s, longitude = %(lon)s,
                  place_name_normalized = %(label)s WHERE id = ANY(%(ids)s)""",
            {"note": note, "lat": town[0], "lon": town[1], "label": label, "ids": [r[0] for r in rows]})
        print(f"{country}: {cur.rowcount} records '{raw}' → {label} ({town[0]}, {town[1]})")


def share(cur, country, least, note, changes):
    cur.execute(
        f"""SELECT {POINT}, count(*) FROM museum_objects
            WHERE {FREE} AND country_en = %(c)s AND latitude IS NOT NULL
              AND lower(btrim(COALESCE(NULLIF(place_name_normalized, ''), city_en, place_name), ' ' || CHR(63))) = lower(%(c)s)
            GROUP BY 1, 2 HAVING count(*) >= %(least)s ORDER BY 3 DESC""", {"c": country, "least": least})
    points = cur.fetchall()
    if len(points) < 2:
        print(f"{country}: one point already")
        return
    keep = points[0]
    cur.execute(
        f"""SELECT latitude, longitude FROM museum_objects
            WHERE {FREE} AND country_en = %s AND ({POINT}) = (%s, %s)
            GROUP BY 1, 2 ORDER BY count(*) DESC LIMIT 1""", (country, keep[0], keep[1]))
    lat, lon = cur.fetchone()
    print(f"{country}: keep {lat}, {lon} ({keep[2]} records)")
    for la, lo, n in points[1:]:
        cur.execute(
            f"""SELECT id, source_link, latitude, longitude, place_name_normalized, geocoding_notes,
                       institution_name, COALESCE(NULLIF(place_name_normalized, ''), city_en, place_name)
                FROM museum_objects WHERE {FREE} AND country_en = %s AND ({POINT}) = (%s, %s)""", (country, la, lo))
        rows = cur.fetchall()
        changes += [r[:6] for r in rows]
        print(f"  {la}, {lo}: {len(rows)} records move, {n} of them country-level")
        for (inst, label), k in Counter(r[6:] for r in rows).most_common(20):
            print(f"    {k:>5}  {inst}: {label}")
        cur.execute(
            f"UPDATE museum_objects SET geocoding_notes = {OLD}, latitude = %(lat)s, longitude = %(lon)s WHERE id = ANY(%(ids)s)",
            {"note": note, "lat": lat, "lon": lon, "ids": [r[0] for r in rows]})


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--country", action="append", required=True)
    p.add_argument("--place", action="append", default=[], metavar="RAW=LABEL", help="with exactly one --country")
    p.add_argument("--min", type=int, default=50)
    p.add_argument("--apply", action="store_true")
    p.add_argument("--backup")
    args = p.parse_args()
    if args.place and len(args.country) != 1:
        p.error("--place needs exactly one --country")
    if args.apply and not args.backup:
        p.error("--apply needs --backup")
    note = f"{TAG} {date.today().isoformat()}"
    changes = []
    conn = get_conn()
    try:
        with conn.cursor() as cur:
            for country in args.country:
                named_towns(cur, country, args.place, note, changes)
                share(cur, country, args.min, note, changes)
        print(f"{len(changes)} records")
        if args.apply:
            keys = ("id", "source_link", "latitude", "longitude", "place_name_normalized", "geocoding_notes")
            with open(args.backup, "x", encoding="utf-8") as f:
                json.dump([dict(zip(keys, r)) for r in changes], f, ensure_ascii=False, default=str)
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

#!/usr/bin/env python3
"""
Every named place gets a country and a point: the desk review of 2026-12-24 of all records,
in every museum, that name a place but had no country or no coordinates, and of points that
could not be right.

complete_places.tsv, one line per record and place:
  - the museum names a building, a people, a region, a valley or an old name: its present-day
    place and country, the old name in historical_name, the building in precise_place
  - a region across borders is a place of its own (normalize/region_points.py)
  - several places ("Egypt or Syria"): one line each (ordinal 1, 2, …), kept in
    museum_object_origins and shown at every one; the record's own label stays
  - place_name is filled (raw) only where it was empty and the museum's page names a place;
    country_from is set where a homonym's country is corrected
  The point's source is in the last column. A place without one documented point is drawn on
  its country's middle, or on its region's.

region_labels.tsv, one line per label: records that sat on a country's middle although the
region they name has its own point ("Attica", "Etruria"), and a country point in the sea.

Verified records are skipped, as is a record whose place name or country has changed since.

Run from etl/:
  python3 fixes/complete_places.py                          # dry run
  python3 fixes/complete_places.py --apply --backup old.json
  python3 fixes/complete_places.py --undo old.json
then SELECT refresh_geospatial_views();
"""
import argparse
import csv
import json
import os
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from audit.audit_places import get_conn  # noqa: E402

TABLE = os.path.join(HERE, "complete_places.tsv")
LABELS = os.path.join(HERE, "region_labels.tsv")
TAG = "[complete-places] 2026-12-24"
FIELDS = ["place_name", "place_name_normalized", "city_en", "country_en", "historical_name", "precise_place",
          "manual_latitude", "manual_longitude", "geocoding_notes"]
SET = ", ".join(f"{f} = %s" for f in FIELDS)


def read(path):
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f, delimiter="\t"))


def plan(cur):
    """[(id, institution, link, old values, new values, origins)]"""
    table = defaultdict(list)
    for r in read(TABLE):
        table[(r["institution"], r["source_link"])].append(r)
    cur.execute(f"""SELECT id, institution_name, source_link, {', '.join(FIELDS)},
                           COALESCE(manual_latitude, latitude) IS NOT NULL
                    FROM museum_objects m
                    WHERE published_at IS NOT NULL AND source_link = ANY(%s) AND COALESCE(review_status, '') <> 'verified'
                      AND NOT EXISTS (SELECT 1 FROM museum_object_origins o WHERE o.object_id = m.id)""",
                ([link for _, link in table],))
    todo = []
    for oid, inst, link, *values, located in cur.fetchall():
        rows = table.get((inst, link))
        if not rows:
            continue
        old, t = dict(zip(FIELDS, values)), rows[0]
        if (old["place_name"] or "") != t["place_name"] or (old["country_en"] or "").strip() != t["country_from"]:
            continue
        if t["country_from"] and located and t["kind"] == "no_point":
            continue
        new = dict(old)
        origins = [(r["site"], r["country"], float(r["latitude"]), float(r["longitude"]), f"{r['point']} {TAG}")
                   for r in sorted(rows, key=lambda r: int(r["ordinal"]))] if len(rows) > 1 else []
        note = [TAG]
        if t["museum_text"]:
            new["place_name"] = t["museum_text"]
            note.append("place_name was empty; read from the museum's page")
        if origins:
            note.append("shown at " + " and ".join(o[0] for o in origins))
        else:
            new.update(place_name_normalized=t["site"], country_en=t["country"],
                       manual_latitude=float(t["latitude"]), manual_longitude=float(t["longitude"]))
            if old["city_en"]:
                new["city_en"] = t["site"]
            for column, field in (("historical_name", "historical_name"), ("spot", "precise_place")):
                if t[column]:
                    new[field] = t[column]
            note.append(f"point: {t['point']}")
            if t["country_from"] != t["country"] and t["country_from"]:
                note.append(f"country_en was '{t['country_from']}'")
        note.append("desk review, not verified")
        new["geocoding_notes"] = " | ".join(x for x in (old["geocoding_notes"], "; ".join(note).replace("; ", " ", 1)) if x)
        todo.append((oid, inst, link, old, new, origins, t["kind"]))
    taken = {r[0] for r in todo}
    for r in read(LABELS):
        cur.execute(f"""SELECT id, institution_name, source_link, {', '.join(FIELDS)} FROM museum_objects
                        WHERE published_at IS NOT NULL AND country_en = %s AND COALESCE(review_status, '') <> 'verified'
                          AND (%s = '*' OR BTRIM(place_name_normalized, '? ') = %s)
                          AND abs(COALESCE(manual_latitude, latitude) - %s) < .02
                          AND abs(COALESCE(manual_longitude, longitude) - %s) < .02""",
                    (r["country"], r["label"], r["label"], float(r["from_latitude"]), float(r["from_longitude"])))
        for oid, inst, link, *values in cur.fetchall():
            if oid in taken:
                continue
            taken.add(oid)
            old = dict(zip(FIELDS, values))
            new = {**old, "manual_latitude": float(r["latitude"]), "manual_longitude": float(r["longitude"])}
            note = f"{TAG} point: {r['point']}; was {r['from_latitude']}, {r['from_longitude']}; desk review, not verified"
            new["geocoding_notes"] = f"{old['geocoding_notes']} | {note}" if old["geocoding_notes"] else note
            todo.append((oid, inst, link, old, new, [], "region_label"))
    return todo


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
        cur.execute("DELETE FROM museum_object_origins WHERE object_id = ANY(%s) AND source LIKE %s",
                    ([r["id"] for r in old], f"%{TAG}%"))
        n = 0
        for r in old:
            cur.execute(f"UPDATE museum_objects SET {SET} WHERE id = %s AND source_link = %s AND geocoding_notes LIKE %s",
                        [r[f] for f in FIELDS] + [r["id"], r["source_link"], f"%{TAG}%"])
            n += cur.rowcount
        conn.commit()
        print(f"restored {n} of {len(old)} records")
        return
    todo = plan(cur)
    print(f"{len(todo)} records to change")
    for (kind, inst), n in sorted(Counter((r[6], r[1]) for r in todo).items(), key=lambda x: (x[0][0], -x[1])):
        print(f"  {n:5d}  {kind}  {inst}")
    if not args.apply:
        print("Dry run: nothing written.")
        return
    with open(args.backup, "x", encoding="utf-8") as f:
        json.dump([{"id": r[0], "source_link": r[2], **r[3]} for r in todo], f, ensure_ascii=False, default=float)
    for oid, _, _, _, new, origins, _ in todo:
        cur.execute(f"UPDATE museum_objects SET {SET} WHERE id = %s", [new[f] for f in FIELDS] + [oid])
        for n, origin in enumerate(origins, 1):
            cur.execute("""INSERT INTO museum_object_origins (object_id, ordinal, label, country_en, latitude, longitude, source)
                           VALUES (%s, %s, %s, %s, %s, %s, %s)""", (oid, n, *origin))
    conn.commit()
    print(f"Wrote {len(todo)} records; old values in {args.backup}. Next: SELECT refresh_geospatial_views();")


if __name__ == "__main__":
    main()

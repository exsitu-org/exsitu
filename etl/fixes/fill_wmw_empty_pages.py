#!/usr/bin/env python3
"""
fill_wmw_empty_pages.py — Weltmuseum Wien rows imported from pages the site sent empty (October 2026).

35 pages had no title, number, place or picture although they answered with HTTP 200 (see read_page in
sources/scrape_wmw.py). Read again on 2 January 2027, they fill only the rows that are still empty, matched by
source_link. import_wmw.py is not for this: it deletes every row missing from its input.

Place: the one the Weltmuseum rows with the same Geography path carry in the database now, so later corrections
(Essaouira, Mitla, Ladakh) hold here too. Without such a row, the reader's own result (scrape_wmw.py map).
Also takes the museum's "no image" drawing off the rows that show it as a picture.

    python3 fixes/fill_wmw_empty_pages.py --records FILE [--makers FILE]             # dry run
    python3 fixes/fill_wmw_empty_pages.py --records FILE [--makers FILE] --apply --undo FILE.json
"""
import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from audit.audit_places import get_conn
from sources.fill_makers import weltmuseum
from sources.import_wmw import INSTITUTION, row_values

TAG = "[wmw-empty-pages]"
PLACE = ("place_name", "place_name_normalized", "city_en", "country_en", "latitude", "longitude")
FIELDS = ("title", "img_url", "image_rights", "inventory_number", "object_date", "object_date_earliest", "object_date_latest",
          "object_date_precision", "object_date_display", "acquisition_year", "acquisition_year_earliest",
          "acquisition_year_latest", "acquisition_date_precision", "acquisition_date_confidence", "origin_event_type_en",
          "origin_is_findspot", "geocoding_status", "geocoding_notes", "maker", "source_read_at", *PLACE)


def same_path(cur, path):
    """The place most rows with this Geography path have: (values, rows with it, rows with the path)."""
    cur.execute(f"""SELECT {', '.join(PLACE[:4])}, COALESCE(manual_latitude, latitude), COALESCE(manual_longitude, longitude),
                           count(*), sum(count(*)) OVER ()
                    FROM museum_objects WHERE institution_name = %s AND published_at IS NOT NULL
                      AND strpos(geocoding_notes, %s) > 0 AND NULLIF(precise_place, '') IS NULL AND place_name IS NOT NULL
                    GROUP BY 1, 2, 3, 4, 5, 6 ORDER BY 7 DESC LIMIT 1""", (INSTITUTION, f'Geography "{path}"'))
    row = cur.fetchone()
    return (dict(zip(PLACE, row[:6])), row[6], int(row[7])) if row else (None, 0, 0)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--records", type=Path, required=True, help="scrape_wmw.py map output of the pages read again")
    parser.add_argument("--makers", type=Path, help='JSONL {"url", "makers": [[role, name]]}: roles of making only')
    parser.add_argument("--read", default="2027-01-02", help="day the pages were read")
    parser.add_argument("--apply", action="store_true", help="write (default: dry run)")
    parser.add_argument("--undo", type=Path, help="with --apply: the old values go here")
    args = parser.parse_args()
    if args.apply and not args.undo:
        parser.error("--apply needs --undo")
    makers = {url: maker for _, url, maker in weltmuseum(args.makers)} if args.makers else {}

    conn = get_conn()
    cur = conn.cursor()
    undo = []
    for r in json.loads(args.records.read_text(encoding="utf-8")):
        cur.execute(f"""SELECT id, {', '.join(FIELDS)} FROM museum_objects
                        WHERE institution_name = %s AND source_link = %s AND review_status IS DISTINCT FROM 'verified'
                          AND COALESCE(img_url, '') = '' AND COALESCE(inventory_number, '') = ''
                          AND COALESCE(place_name, '') = ''""", (INSTITUTION, r["source_link"]))
        rows = cur.fetchall()
        if len(rows) != 1:
            print(f"SKIPPED, {len(rows)} empty rows: {r['source_link']}")
            continue
        old = dict(zip(("id", *FIELDS), rows[0]))
        new = {k: v for k, v in row_values(r).items() if k in FIELDS}
        path = re.search(r'Geography "([^"]*)"', r["geocoding_notes"])
        place, n, total = same_path(cur, path[1]) if path else (None, 0, 0)
        new["city_en"] = None
        note = re.sub(r"^\[wmw\] \S+ ", "", r["geocoding_notes"])
        if place:
            new.update(place)
            new["geocoding_status"] = "ok" if place["latitude"] is not None else "ambiguous"
            note = f'origin from Weltmuseum Wien Geography "{path[1]}"; place as on {n} of {total} rows with this path; desk review, not verified'
        if new["place_name"]:
            new["origin_event_type_en"], new["origin_is_findspot"] = "Attributed place", False
        new["geocoding_notes"] = f"{old['geocoding_notes']} | {TAG} {args.read} page read again, it was empty in October; {note}"
        new["maker"] = makers.get(r["source_link"])
        new["source_read_at"] = args.read
        print(f"{old['id']}  {new['inventory_number']}  {new['place_name']} -> {new['place_name_normalized']}, {new['country_en']} "
              f"({new['latitude']}, {new['longitude']}; {n}/{total})  {new['object_date']}  {new['acquisition_year']}  {new['maker']}")
        undo.append(old)
        cur.execute(f"UPDATE museum_objects SET {', '.join(f'{f} = %({f})s' for f in FIELDS)}, updated_at = now() WHERE id = %(id)s",
                    {**new, "id": old["id"]})
        for t in r["time"]:
            cur.execute("INSERT INTO components_time_name_time_infos (time_name, time_start, time_end) VALUES (%s, %s, %s) RETURNING id",
                        (t["time_name"], t["time_start"], t["time_end"]))
            cur.execute("""INSERT INTO museum_objects_components (entity_id, component_id, component_type, field, "order")
                           VALUES (%s, %s, 'time-name.time-info', 'time', 1)""", (old["id"], cur.fetchone()[0]))
    filled = len(undo)
    cur.execute("""SELECT id, img_url, image_rights FROM museum_objects WHERE institution_name = %s
                   AND img_url LIKE '%%/WMW_Platzhalter%%' AND review_status IS DISTINCT FROM 'verified'""", (INSTITUTION,))
    drawings = cur.fetchall()
    undo += [dict(zip(("id", "img_url", "image_rights"), row)) for row in drawings]
    cur.execute("UPDATE museum_objects SET img_url = NULL, image_rights = NULL, updated_at = now() WHERE id = ANY(%s)",
                ([row[0] for row in drawings],))
    print(f"\n{filled} empty rows filled, {len(drawings)} 'no image' drawings taken off")
    if not args.apply:
        conn.rollback()
        print("Dry run: nothing written. Use --apply.")
        return
    args.undo.write_text(json.dumps(undo, ensure_ascii=False, default=str, indent=1), encoding="utf-8")
    conn.commit()
    print(f"Written; old values in {args.undo}. Now SELECT refresh_geospatial_views();")


if __name__ == "__main__":
    main()

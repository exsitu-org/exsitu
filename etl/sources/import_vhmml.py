#!/usr/bin/env python3
"""
import_vhmml.py — load data/vhmml/vhmml_objects.json (scrape_vhmml.py) into museum_objects

The rows of this import are those whose geocoding_notes start with [vhmml]. Upserts them by source_link in
one transaction: existing rows keep their id, manuscripts no longer in the data are deleted, time / link
components are rebuilt. Rows with review_status = 'verified' are never touched.

A town the index already shows takes the point used there; a record with only a country takes the
country's one point (normalize/country_points.tsv). No pictures: the records are inventory-number cards.

Reads DB credentials from backend/.env; DATABASE_NAME in the environment wins over the file, for a trial
on a copy. Dry run by default.

Usage (from etl/):
    python3 sources/import_vhmml.py              # dry run: counts, nothing written
    python3 sources/import_vhmml.py --apply
Then run the place pipeline (CLAUDE.md, "After a data import") and SELECT refresh_geospatial_views();
"""

import argparse
import csv
import json
import sys
from pathlib import Path

ETL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ETL))
from audit.audit_places import get_conn
from sources.scrape_joconde import km
from sources.scrape_vhmml import NOTE_TAG

SAME_TOWN_KM = 25
COLUMNS = [
    "object_id", "title", "img_url", "latitude", "longitude",
    "institution_name", "institution_place", "institution_latitude", "institution_longitude",
    "institution_city_en", "institution_country_en", "source_link",
    "place_name", "place_name_normalized", "country_en", "city_en", "historical_name",
    "geocoder_source", "geocoding_status", "geocoding_notes", "review_status",
    "object_date", "object_date_earliest", "object_date_latest", "object_date_precision", "object_date_display",
    "inventory_number", "maker",
]


def plain(label):
    return (label or "").removesuffix("?")


def known_points(cur):
    """(label, country) → the point most rows of the index use, without the rows of this import."""
    cur.execute("""
        SELECT DISTINCT ON (label, country_en) label, country_en, lat, lon FROM (
            SELECT place_name_normalized AS label, country_en, COALESCE(manual_latitude, latitude)::float AS lat,
                   COALESCE(manual_longitude, longitude)::float AS lon, COUNT(*) AS n
            FROM museum_objects
            WHERE published_at IS NOT NULL AND latitude IS NOT NULL AND country_en IS NOT NULL
              AND place_name_normalized IS NOT NULL AND COALESCE(geocoding_notes, '') NOT LIKE %s
            GROUP BY 1, 2, 3, 4) p
        ORDER BY label, country_en, n DESC, lat, lon""", (NOTE_TAG + "%",))
    return {(label, country): (lat, lon) for label, country, lat, lon in cur.fetchall()}


def set_points(records, points):
    """Country-only records go to the country's point, towns to the point the index already uses."""
    with (ETL / "normalize" / "country_points.tsv").open(encoding="utf-8", newline="") as f:
        countries = {r["country"]: (float(r["latitude"]), float(r["longitude"])) for r in csv.DictReader(f, delimiter="\t")}
    moved, far = 0, set()
    for record in records:
        if not record["city_en"]:
            record["latitude"], record["longitude"] = countries[record["country_en"]]
            continue
        label = plain(record["place_name_normalized"])
        point, here = points.get((label, record["country_en"])), (record["latitude"], record["longitude"])
        if point and km(here, point) > SAME_TOWN_KM:
            far.add((label, record["country_en"], here, point))
        elif point and point != here:
            record["latitude"], record["longitude"] = point
            moved += 1
    return moved, far


def row_values(record):
    values = {column: record.get(column) for column in COLUMNS}
    start, end, shown = record["object_date_earliest"], record["object_date_latest"], record["object_date"]
    values.update(object_date_display=shown, object_date_precision=(
        "unknown" if start is None else "circa" if shown.endswith("?") else "exact" if start == end else "range"))
    return values


def main():
    parser = argparse.ArgumentParser(description="Import vhmml_objects.json into museum_objects")
    parser.add_argument("--apply", action="store_true", help="Write to the database (default: dry run)")
    parser.add_argument("--input", type=Path, default=ETL / "data" / "vhmml" / "vhmml_objects.json")
    args = parser.parse_args()

    records = json.loads(args.input.read_text(encoding="utf-8"))
    links = [r["source_link"] for r in records]
    assert len(links) == len(set(links)), "duplicate source_link in input"
    assert all(r["geocoding_notes"].startswith(NOTE_TAG) for r in records)

    conn = get_conn()
    cur = conn.cursor()
    moved, far = set_points(records, known_points(cur))
    cur.execute("SELECT source_link, id, review_status FROM museum_objects WHERE geocoding_notes LIKE %s", (NOTE_TAG + "%",))
    existing = {link: (row_id, status) for link, row_id, status in cur.fetchall()}
    cur.execute("SELECT COUNT(*) FROM museum_objects WHERE source_link = ANY(%s) AND COALESCE(geocoding_notes, '') NOT LIKE %s",
                (links, NOTE_TAG + "%"))
    elsewhere = cur.fetchone()[0]
    gone = [row_id for link, (row_id, status) in existing.items() if link not in set(links) and status != "verified"]
    print(f"{len(records)} to import from {len({r['institution_name'] for r in records})} libraries")
    print(f"{sum(link in existing for link in links)} update existing rows, {sum(link not in existing for link in links)} new, "
          f"{len(gone)} deleted; {moved} moved to the point the index already uses; "
          f"{elsewhere} source links already held by other rows")
    for label in sorted(far):
        print("the index has this name elsewhere, point kept:", *label)
    if elsewhere:
        raise SystemExit("Stopped: these pages are already indexed by other rows.")
    if not args.apply:
        print("Dry run: nothing written. Use --apply.")
        conn.rollback()
        return

    def drop_components(row_ids):
        # Component rows are not deleted by the cascade on museum_objects_components.
        if row_ids:
            cur.execute("""
                WITH c AS (DELETE FROM museum_objects_components WHERE entity_id = ANY(%s)
                           RETURNING component_id, component_type)
                , t AS (DELETE FROM components_time_name_time_infos WHERE id IN
                        (SELECT component_id FROM c WHERE component_type = 'time-name.time-info'))
                DELETE FROM components_object_links_object_link_infos WHERE id IN
                        (SELECT component_id FROM c WHERE component_type = 'object-links.object-link-info')""", (list(row_ids),))

    def add_component(row_id, table, kind, field, values):
        names = list(values)
        cur.execute(f"INSERT INTO {table} ({', '.join(names)}) VALUES ({', '.join(['%s'] * len(names))}) RETURNING id",
                    list(values.values()))
        cur.execute('INSERT INTO museum_objects_components (entity_id, component_id, component_type, field, "order") '
                    "VALUES (%s, %s, %s, %s, 1)", (row_id, cur.fetchone()[0], kind, field))

    drop_components(gone)
    if gone:
        cur.execute("DELETE FROM museum_objects WHERE id = ANY(%s)", (gone,))
    drop_components([row_id for link, (row_id, status) in existing.items() if link in set(links) and status != "verified"])
    insert = (f"INSERT INTO museum_objects ({', '.join(COLUMNS)}, created_at, updated_at, published_at) "
              f"VALUES ({', '.join(['%s'] * len(COLUMNS))}, now(), now(), now()) RETURNING id")
    update = f"UPDATE museum_objects SET {', '.join(c + ' = %s' for c in COLUMNS)}, updated_at = now() WHERE id = %s"
    written = kept = 0
    for record in records:
        values = row_values(record)
        row_id, status = existing.get(record["source_link"], (None, None))
        if status == "verified":
            kept += 1
            continue
        if row_id:
            cur.execute(update, [values[c] for c in COLUMNS] + [row_id])
        else:
            cur.execute(insert, [values[c] for c in COLUMNS])
            row_id = cur.fetchone()[0]
        written += 1
        if values["object_date_earliest"] is not None:
            add_component(row_id, "components_time_name_time_infos", "time-name.time-info", "time",
                          {"time_name": record["object_date"], "time_start": str(values["object_date_earliest"]),
                           "time_end": str(values["object_date_latest"])})
        add_component(row_id, "components_object_links_object_link_infos", "object-links.object-link-info", "object_links",
                      {"link_text": record["source_link"], "link_display": "Institution object page" if "w3id.org" not in record["source_link"] else "vHMML catalogue page"})
    conn.commit()
    print(f"{written} rows written, {len(gone)} deleted, {kept} verified rows left alone. Now run the place pipeline and "
          "SELECT refresh_geospatial_views();")


if __name__ == "__main__":
    main()

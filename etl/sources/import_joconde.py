#!/usr/bin/env python3
"""
import_joconde.py — load data/joconde/joconde_objects.json (scrape_joconde.py map --write) into museum_objects

Each record belongs to its own museum; the rows of this import are those whose geocoding_notes start
with [joconde]. Upserts them by source_link in one transaction: existing rows keep their id, artifacts
no longer in the data are deleted, time / link components are rebuilt. Rows with
review_status = 'verified' are never touched.

Left out: Louvre deposits whose inventory number is in the Louvre index (already indexed from the
Louvre). A country or town the index already shows takes the point used there, so no second site of
the same name appears.

Images: shown from the museum's or POP's own server, never copied, with the credit POP gives. Left
out, so the record shows as an inventory-number card: images whose credit asks for permission or
reserves rights, works of artists still under copyright (Artiste_sous_droits), and since 2027-01-01
every image whose credit names no open licence (a bare © or name keeps its credit only). Paris Musées
images use the address in parismusees_images.jsonl (fetch_parismusees_images.py).

Reads DB credentials from backend/.env; DATABASE_NAME in the environment wins over the file, for a
trial on a copy. Dry run by default.

Usage:
    python sources/import_joconde.py              # dry run: counts, nothing written
    python sources/import_joconde.py --apply
Then run the place pipeline (CLAUDE.md, "After a data import") and
SELECT refresh_geospatial_views();
"""

import argparse
import json
import re
import sys
from pathlib import Path

ETL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ETL))
from audit.audit_places import get_conn
from sources.scrape_joconde import NOTE_TAG, OPEN_LICENCE, fold, km, rights_class

SAME_TOWN_KM = 25
COLUMNS = [
    "object_id", "title", "img_url", "image_rights", "latitude", "longitude",
    "institution_name", "institution_place", "institution_latitude", "institution_longitude",
    "institution_city_en", "institution_country_en", "source_link",
    "place_name", "place_name_normalized", "country_en", "city_en", "historical_name",
    "geocoder_source", "geocoding_status", "geocoding_notes", "review_status",
    "object_date", "object_date_earliest", "object_date_latest", "object_date_precision", "object_date_display",
    "inventory_number",
]


def one_date(text):
    """(start, end) of "1907", "19e siècle", "4e quart 19e siècle", "2e millénaire av JC"; else None."""
    text = text.strip().lower()
    before = bool(re.search(r"\bav(?:ant)?\.? ?j\.?-?c", text)) or text.startswith("-")
    m = re.search(r"(\d{1,2})(?:er|ère|e|ème|è) (siècle|millénaire)", text)
    if m:
        size = 100 if m[2] == "siècle" else 1000
        n = int(m[1])
        if not n:
            return None
        start, end = (-n * size, -(n - 1) * size - 1) if before else ((n - 1) * size + 1, n * size)
        part = re.search(r"([1-4])(?:er|ère|e|ème) (quart|tiers|moitié)", text)
        if part:
            count = {"quart": 4, "tiers": 3, "moitié": 2}[part[2]]
            if int(part[1]) > count:
                return None
            step = size / count
            start, end = int(start + step * (int(part[1]) - 1)), int(start + step * int(part[1]) - 1)
        return start, end
    m = re.fullmatch(r"(?:vers |en )?-?(\d{3,4})(?: ?(?:vers|\(vers\)))?(?: ?av(?:ant)?\.? ?j\.?-?c\.?)?", text)
    if m:
        year = -int(m[1]) if before else int(m[1])
        return year, year
    return None


def date_range(text):
    """(earliest, latest, precision); one unread part leaves the whole date unread."""
    parts = [one_date(p) for p in re.split(r"[;,]", text or "") if p.strip()]
    if not parts or None in parts:
        return None, None, "unknown"
    start, end = min(p[0] for p in parts), max(p[1] for p in parts)
    if end > 2030:
        return None, None, "unknown"
    return start, end, "circa" if "vers" in text else "exact" if start == end else "range"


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


def use_known_point(record, points):
    """Move a country, or a town within 25 km, to the point the index already uses."""
    label = plain(record["place_name_normalized"])
    point = points.get((label, record["country_en"]))
    if not point or record["latitude"] is None:
        return False
    here = (record["latitude"], record["longitude"])
    if label != record["country_en"] and record["city_en"] and km(here, point) > SAME_TOWN_KM:
        return False
    record["latitude"], record["longitude"] = point
    return point != here


def fitting_credit(credit, limit=255):
    """A credit too long for its column keeps its distinct parts, those with a licence first."""
    if not credit or len(credit) <= limit:
        return credit
    kept = []
    for part in sorted(dict.fromkeys(p.strip() for p in credit.split(";")), key=lambda p: not p.startswith("CC")):
        if len("; ".join(kept + [part])) <= limit:
            kept.append(part)
    return "; ".join(kept) or None


def shown_image(page, protected, paris_musees):
    """(address, credit) of the first image exsitu may show, else (None, None)."""
    credit = (page.get("credit") or "").strip() or None
    basis = rights_class(credit, protected)[1]
    if basis == "restriction in the credit" or protected:
        return None, None
    if not OPEN_LICENCE.search(fold(credit or "")):
        return None, fitting_credit(credit)
    for url in page.get("images") or []:
        if url.endswith("/manifest"):
            url = paris_musees.get(page["reference"])
        if url and url.startswith("https://"):
            return url, fitting_credit(credit)
    return None, None


def add_images(records, data_dir):
    protected = set()
    for line in (data_dir / "joconde_rows.jsonl").open(encoding="utf-8"):
        row = json.loads(line)
        if "oui" in row.get("Artiste_sous_droits", ""):
            protected.add(row["Reference"])
    file = data_dir / "parismusees_images.jsonl"
    paris_musees = {}
    if file.exists():
        paris_musees = {r["reference"]: r["image"] for r in map(json.loads, file.open(encoding="utf-8"))}
    images = {}
    for line in (data_dir / "joconde_pages.jsonl").open(encoding="utf-8"):
        page = json.loads(line)
        images[page["reference"]] = shown_image(page, page["reference"] in protected, paris_musees)
    for record in records:
        reference = record["source_link"].rsplit("/", 1)[1]
        record["img_url"], record["image_rights"] = images.get(reference, (None, None))


def row_values(record):
    values = {column: record.get(column) for column in COLUMNS}
    start, end, precision = date_range(record["object_date"])
    values.update(object_date_earliest=start, object_date_latest=end, object_date_precision=precision,
                  object_date_display=record["object_date"])
    return values


def main():
    parser = argparse.ArgumentParser(description="Import joconde_objects.json into museum_objects")
    parser.add_argument("--apply", action="store_true", help="Write to the database (default: dry run)")
    parser.add_argument("--images-only", action="store_true", help="Only update the image and its credit on rows already imported")
    parser.add_argument("--data-dir", type=Path, default=ETL / "data" / "joconde")
    args = parser.parse_args()

    records = json.loads((args.data_dir / "joconde_objects.json").read_text(encoding="utf-8"))
    overlap = json.loads((args.data_dir / "joconde_louvre_overlap.json").read_text(encoding="utf-8"))
    in_louvre = {r["source_link"] for r in overlap if r["same_number_in_louvre_index"]}
    mapped = len(records)
    records = [r for r in records if r["source_link"] not in in_louvre]
    links = [r["source_link"] for r in records]
    assert len(links) == len(set(links)), "duplicate source_link in input"
    assert all(r["geocoding_notes"].startswith(NOTE_TAG) for r in records)

    add_images(records, args.data_dir)
    print(f"{sum(r['img_url'] is not None for r in records)} with an image")

    conn = get_conn()
    cur = conn.cursor()
    if args.images_only:
        cur.execute("""UPDATE museum_objects m SET img_url = v.img_url, image_rights = v.credit, updated_at = now()
                       FROM unnest(%s::text[], %s::text[], %s::text[]) AS v (source_link, img_url, credit)
                       WHERE m.source_link = v.source_link AND m.geocoding_notes LIKE %s
                       AND m.review_status IS DISTINCT FROM 'verified'
                       AND (m.img_url, m.image_rights) IS DISTINCT FROM (v.img_url, v.credit)""",
                    ([r["source_link"] for r in records], [r["img_url"] for r in records],
                     [r["image_rights"] for r in records], NOTE_TAG + "%"))
        print(f"{cur.rowcount} rows changed" + ("" if args.apply else " (dry run: nothing written)"))
        conn.commit() if args.apply else conn.rollback()
        return
    points = known_points(cur)
    moved = sum(use_known_point(r, points) for r in records)
    cur.execute("SELECT source_link, id, review_status FROM museum_objects WHERE geocoding_notes LIKE %s", (NOTE_TAG + "%",))
    existing = {link: (row_id, status) for link, row_id, status in cur.fetchall()}
    cur.execute("SELECT COUNT(*) FROM museum_objects WHERE source_link = ANY(%s) AND COALESCE(geocoding_notes, '') NOT LIKE %s",
                (links, NOTE_TAG + "%"))
    elsewhere = cur.fetchone()[0]
    gone = [row_id for link, (row_id, status) in existing.items() if link not in set(links) and status != "verified"]
    print(f"{mapped} mapped, {mapped - len(records)} left out (already indexed from the Louvre), {len(records)} to import "
          f"from {len({r['institution_name'] for r in records})} museums, {sum(r['latitude'] is not None for r in records)} with a point")
    print(f"{sum(link in existing for link in links)} update existing rows, {sum(link not in existing for link in links)} new, "
          f"{len(gone)} deleted; {moved} moved to the point the index already uses; "
          f"{elsewhere} source links already held by other rows")
    dated = sum(date_range(r["object_date"])[0] is not None for r in records)
    print(f"{dated} of {sum(bool(r['object_date']) for r in records)} dates read as years")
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
                      {"link_text": record["source_link"], "link_display": "Institution object page"})
    conn.commit()
    print(f"{written} rows written, {len(gone)} deleted, {kept} verified rows left alone. Now run the place pipeline and "
          "SELECT refresh_geospatial_views();")


if __name__ == "__main__":
    main()

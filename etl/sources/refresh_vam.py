#!/usr/bin/env python3
"""
refresh_vam.py — re-read every indexed V&A record from the V&A's API

The V&A's API terms ask that content is not kept for more than four weeks. This reads all indexed
records again and brings title (or object type), inventory number, maker and image link to the V&A's
current state. A record the V&A has removed (its own page answers 404 or 410) is unpublished, not
deleted. Verified rows are left alone. A changed place of origin is listed for review, never
written: places here are reviewed by hand.

It stops without writing when the API fails, or when more records than expected would vanish or
lose their image. The old values go to a CSV first. Nothing the API returns is kept.

Usage (from etl/):
    python3 sources/refresh_vam.py                     # dry run
    python3 sources/refresh_vam.py --apply
    python3 sources/refresh_vam.py --apply --min-days 20   # scheduled: skip if the last run is newer
"""
import argparse
import csv
import json
import re
import sys
import time
from collections import Counter
from pathlib import Path

import requests

ETL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ETL))
from audit.audit_places import get_conn  # noqa: E402

VAM = "Victoria and Albert Museum"
SEARCH = "https://api.vam.ac.uk/v2/objects/search"
RECORD = "https://api.vam.ac.uk/v2/museumobject"
IMAGE = "https://framemark.vam.ac.uk/collections/{}/full/!800,800/0/default.jpg"
SYSTEM_NUMBER = re.compile(r"/item/(O\d+)")
ASSET = re.compile(r"framemark\.vam\.ac\.uk/collections/([^/]+)/")
QUERY_LIMIT = 128  # characters the search accepts
PAUSE = 0.3
MAX_GONE = 0.01
MAX_IMAGES_LOST = 0.03


# Named on the record for something other than making the artifact.
NOT_MAKING = re.compile(r"^(author|editor|emperors?|publisher|retailer|proprietor|inventor|advertising agency|after|issued by|commissioned by)$", re.I)


def clean(value):
    return re.sub(r"\s+", " ", value).strip() if isinstance(value, str) else ""


def batches(numbers):
    """Groups of system numbers whose "A | B | C" query fits the search."""
    batch = []
    for number in numbers:
        if batch and len(" | ".join(batch + [number])) > QUERY_LIMIT:
            yield batch
            batch = []
        batch.append(number)
    if batch:
        yield batch


def maker_of(record):
    """The person or workshop the V&A names as maker, or None."""
    maker = record.get("_primaryMaker") or {}
    name, role = clean(maker.get("name")), clean(maker.get("association"))
    if not name or re.match(r"\W*(unknown|unidentified|anonymous)\b", name, re.I) or NOT_MAKING.match(role):
        return None
    return f"Workshop of {name}" if role.lower() == "workshop of" else name


def changes(row, record):
    """Fields of a stored row that differ from the V&A's current record."""
    new = {}
    title = clean(record.get("_primaryTitle")) or clean(record.get("objectType"))
    if title and title != (row["title"] or ""):
        new["title"] = title
    number = clean(record.get("accessionNumber"))
    if number and number != (row["inventory_number"] or ""):
        new["inventory_number"] = number
    if maker_of(record) != (row.get("maker") or None):
        new["maker"] = maker_of(record)
    asset = clean(record.get("_primaryImageId"))
    stored = ASSET.search(row["img_url"] or "")
    if asset and not (stored and stored[1] == asset):
        # An image that is new here is left out when the V&A puts a warning on the record.
        if row["img_url"] or not record.get("_warningTypes"):
            new["img_url"] = IMAGE.format(asset)
    elif not asset and row["img_url"]:
        new["img_url"] = None
    return new


def get(session, url, params=None):
    for wait in (5, 30, 120, 600, None):
        try:
            answer = session.get(url, params=params, timeout=60)
            if answer.status_code in (404, 410):
                return None
            if answer.status_code in (401, 403):
                raise SystemExit(f"Stopped, nothing written: HTTP {answer.status_code} from the V&A")
            answer.raise_for_status()
            return answer.json()
        except (requests.RequestException, ValueError) as error:
            if wait is None:
                raise SystemExit(f"Stopped, nothing written: the V&A API does not answer ({type(error).__name__})")
            time.sleep(wait)


def read_all(numbers):
    """{system number: record}, with None for a record the V&A no longer has."""
    session = requests.Session()
    session.headers["User-Agent"] = "exsitu-etl/1.0"
    found = {}
    for n, batch in enumerate(batches(numbers), 1):
        answer = get(session, SEARCH, {"q": " | ".join(batch), "page_size": 100})
        if not answer or "records" not in answer:
            raise SystemExit("Stopped, nothing written: unexpected answer from the V&A search")
        found.update({r["systemNumber"]: r for r in answer["records"] if r["systemNumber"] in batch})
        if n % 400 == 0:
            print(f"  {len(found)} read", flush=True)
        time.sleep(PAUSE)
    absent = [n for n in numbers if n not in found]
    if len(absent) > 10 * MAX_GONE * len(numbers):
        raise SystemExit(f"Stopped, nothing written: {len(absent)} records missing from the search")
    for number in absent:
        # The search can miss a record that still has its page: only that page decides.
        if get(session, f"{RECORD}/{number}") is None:
            found[number] = None
        time.sleep(PAUSE)
    return found


def main():
    parser = argparse.ArgumentParser(description="Re-read all indexed V&A records")
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    parser.add_argument("--min-days", type=float, default=0, help="do nothing if the last applied run is newer")
    parser.add_argument("--out-dir", type=Path, default=ETL / "reports" / "vam_refresh")
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    stamp = args.out_dir / "last_run.json"
    if args.min_days and stamp.exists():
        days = (time.time() - json.loads(stamp.read_text())["time"]) / 86400
        if days < args.min_days:
            print(f"Last run {days:.0f} days ago: nothing to do.")
            return

    conn = get_conn()
    cur = conn.cursor()
    cur.execute("""SELECT id, source_link, title, inventory_number, maker, img_url, place_name FROM museum_objects
                   WHERE institution_name = %s AND published_at IS NOT NULL
                     AND review_status IS DISTINCT FROM 'verified' ORDER BY id""", (VAM,))
    names = [c[0] for c in cur.description]
    rows = [dict(zip(names, r)) for r in cur.fetchall()]
    conn.rollback()  # no transaction stays open while the API is read
    for row in rows:
        match = SYSTEM_NUMBER.search(row["source_link"] or "")
        row["number"] = match[1] if match else None
    numbers = sorted({r["number"] for r in rows if r["number"]})
    print(f"{len(rows)} rows, {len(numbers)} V&A records to read", flush=True)
    records = read_all(numbers)

    updates, gone, places, count = [], [], [], Counter()
    for row in rows:
        if row["number"] not in records:
            count["not in the search, page still there"] += 1
        elif records[row["number"]] is None:
            gone.append(row)
        else:
            record = records[row["number"]]
            new = changes(row, record)
            for field, value in new.items():
                count[f"{field} {'removed' if value is None else 'changed' if row[field] else 'added'}"] += 1
            if new:
                updates.append((row, new))
            place = clean(record.get("_primaryPlace"))
            if place and place != clean(row["place_name"]):
                places.append((row, place))
    print(f"{len(updates)} rows change, {len(gone)} gone, {len(places)} with another place (for review)")
    for name, n in count.most_common():
        print(f"  {name}: {n}")
    if len(gone) > MAX_GONE * len(rows) or count["img_url removed"] > MAX_IMAGES_LOST * len(rows):
        raise SystemExit("Stopped, nothing written: more records gone or images lost than expected. Check by hand.")

    day = time.strftime("%Y%m%d")
    with open(args.out_dir / f"places_{day}.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["source_link", "stored", "vam"])
        writer.writerows([row["source_link"], row["place_name"], place] for row, place in places)
    if not args.apply:
        for row, new in updates[:12]:
            print("  ", row["source_link"], {k: (row[k], v) for k, v in new.items()})
        for row in gone[:12]:
            print("   gone", row["source_link"])
        print("Dry run: nothing written. Use --apply.")
        return

    with open(args.out_dir / f"undo_{time.strftime('%Y%m%d-%H%M%S')}.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["id", "source_link", "title", "inventory_number", "maker", "img_url", "unpublished"])
        for row in [r for r, _ in updates] + gone:
            writer.writerow([row["id"], row["source_link"], row["title"], row["inventory_number"], row["maker"], row["img_url"],
                             records[row["number"]] is None])
    for row, new in updates:
        cur.execute(f"UPDATE museum_objects SET {', '.join(f + ' = %s' for f in new)}, updated_at = now() "
                    "WHERE id = %s AND source_link = %s AND review_status IS DISTINCT FROM 'verified'",
                    [*new.values(), row["id"], row["source_link"]])
    for row in gone:
        cur.execute("""UPDATE museum_objects SET published_at = NULL, updated_at = now(),
                         geocoding_notes = concat_ws(' | ', NULLIF(geocoding_notes, ''), %s)
                       WHERE id = %s AND source_link = %s AND review_status IS DISTINCT FROM 'verified'""",
                    (f"[vam-refresh] unpublished {time.strftime('%Y-%m-%d')}: the V&A has removed this record",
                     row["id"], row["source_link"]))
    read = [row["id"] for row in rows if records.get(row["number"])]
    cur.execute("UPDATE museum_objects SET source_read_at = CURRENT_DATE WHERE id = ANY(%s)", (read,))
    conn.commit()
    if updates or gone:
        cur.execute("SELECT refresh_geospatial_views()")
        conn.commit()
    stamp.write_text(json.dumps({"time": time.time(), "day": day, "rows": len(rows), "changed": len(updates), "gone": len(gone)}))
    print(f"Written: {len(updates)} rows changed, {len(gone)} unpublished. Map views refreshed.")


if __name__ == "__main__":
    main()

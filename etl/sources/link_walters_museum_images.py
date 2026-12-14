#!/usr/bin/env python3
"""
link_walters_museum_images.py — Give a Walters row with no image the museum's own
image for that record.

The Walters import takes images only from the museum's Wikimedia Commons upload
(about half of the collection). art.csv names an image file for most of the other
records too, and the museum serves it at art.thewalters.org/images/art/<file>
(hotlinkable, no referrer needed; the museum's pages are what Cloudflare blocks).
A row without an image takes the first file art.csv lists for its record, only
when the file name carries the record's own accession number and
when that URL answers with an image. Hotlinked, never copied. The museum
publishes its images under CC0, as for the Commons rows.

Rows are matched by source_link + institution (art.csv ResourceURL). Never touches
review_status = 'verified'. Changed rows carry [walters-museum-img] in
geocoding_notes; to undo:
    UPDATE museum_objects SET img_url = NULL, image_rights = NULL
    WHERE institution_name = 'The Walters Art Museum'
      AND geocoding_notes LIKE '%[walters-museum-img]%';

Usage (from etl/):
    python sources/link_walters_museum_images.py            # dry run: counts + sample, no writes
    python sources/link_walters_museum_images.py --apply
Then SELECT refresh_geospatial_views();
"""

import argparse
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import os
import sys
from collections import Counter

ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # etl/
sys.path.insert(0, ETL)  # modules in etl/ itself and in its folders
from fix_walters_shared_images import HEADERS, INSTITUTION, get_conn, image_files, load_art_csv

BASE = "https://art.thewalters.org/images/art/"
RIGHTS = "http://creativecommons.org/publicdomain/zero/1.0/"
NOTE_TAG = "[walters-museum-img]"
SLEEP = 0.3


def opens(url):
    time.sleep(SLEEP)
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={**HEADERS, "Range": "bytes=0-0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status in (200, 206) and r.headers.get("Content-Type", "").startswith("image/")
        except urllib.error.HTTPError as e:
            if e.code in (429, 503):
                time.sleep(10 * (attempt + 1))
                continue
            return False
        except (urllib.error.URLError, TimeoutError):
            time.sleep(3)
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--limit", type=int, default=0, help="check only this many candidates (dry-run sampling)")
    args = ap.parse_args()

    art = load_art_csv()
    conn = get_conn()
    with conn.cursor() as cur:
        cur.execute(
            "SELECT source_link, img_url, COALESCE(review_status, '') FROM museum_objects WHERE institution_name = %s",
            (INSTITUTION,),
        )
        rows = {l: (i, s) for l, i, s in cur.fetchall()}
    conn.rollback()

    todo = []
    for r in art:
        link = r["ResourceURL"]
        files = image_files(r)
        # only a file named for the record itself: a part (22.5.2) listing its parent's photo (22.5_…) is left out
        own = files and re.search(r"(?<![\d.])" + re.escape(r["AccessionNumber"]) + r"(?!\d)", files[0])
        if link in rows and not rows[link][0] and rows[link][1] != "verified" and own:
            todo.append((link, r["AccessionNumber"], BASE + urllib.parse.quote(files[0])))
    print(f"{len(todo)} rows without image have a museum image file")
    if args.limit:
        todo = todo[: args.limit]

    ok, bad = [], []
    for t in todo:
        (ok if opens(t[2]) else bad).append(t)
    print(f"opens: {len(ok)}, does not open: {len(bad)}")
    for t in bad[:15]:
        print("  no image:", t[1], t[2])
    print("extensions:", dict(Counter(t[2].rsplit('.', 1)[-1].lower() for t in ok)))
    for t in ok[:8]:
        print("  e.g.", t[1], t[2])

    if not args.apply:
        print("dry run — nothing written (use --apply)")
        return
    n = 0
    with conn.cursor() as cur:
        for link, _, url in ok:
            cur.execute(
                """UPDATE museum_objects SET img_url = %s, image_rights = %s,
                     geocoding_notes = CONCAT_WS(' ', NULLIF(geocoding_notes, ''), %s)
                   WHERE institution_name = %s AND source_link = %s AND img_url IS NULL
                     AND COALESCE(review_status, '') <> 'verified'""",
                (url, RIGHTS, NOTE_TAG, INSTITUTION, link),
            )
            n += cur.rowcount
    conn.commit()
    print(f"updated {n} rows")


if __name__ == "__main__":
    main()

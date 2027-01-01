#!/usr/bin/env python3
"""
add_vhmml_images.py — link the library's own picture to vHMML manuscripts (data/vhmml/vhmml_images.json,
from vhmml_library_images.py). Sets img_url and image_rights only, matched by source_link + institution, on rows
of the vHMML import that have no picture. Undo: empty both again on rows whose geocoding_notes start with [vhmml].

Usage (from etl/):  python3 sources/add_vhmml_images.py [--apply]
"""
import json
import sys
from pathlib import Path

ETL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ETL))
from audit.audit_places import get_conn
from sources.scrape_vhmml import NOTE_TAG


def main():
    images = list(json.loads((ETL / "data" / "vhmml" / "vhmml_images.json").read_text(encoding="utf-8")).values())
    conn = get_conn()
    cur = conn.cursor()
    changed = 0
    for image in images:
        cur.execute("""UPDATE museum_objects SET img_url = %(img_url)s, image_rights = %(rights)s
                       WHERE source_link = %(source_link)s AND institution_name = %(institution_name)s
                         AND geocoding_notes LIKE %(tag)s AND COALESCE(img_url, '') = ''
                         AND review_status IS DISTINCT FROM 'verified'""", {**image, "tag": NOTE_TAG + "%"})
        changed += cur.rowcount
    print(f"{len(images)} pictures, {changed} rows")
    if "--apply" in sys.argv:
        conn.commit()
    else:
        conn.rollback()
        print("Dry run: nothing written. Use --apply.")


if __name__ == "__main__":
    main()

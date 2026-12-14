#!/usr/bin/env python3
"""Export verified SMB image replacements for the gallery, without database writes.

The current SMB catalogue check takes priority over historical asset checks.
Only published public image URLs are exported. Pass --current-urls a JSON list
of current SMB museum-digital image URLs to limit the export to those in use.
"""

import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit


HERE = Path(__file__).resolve().parents[1]  # etl/
OUTPUT = HERE.parent / "frontend/lib/smb-display-images.json"
SEARCH_ASSET = re.compile(r"/media/images/thumbs/extra_large/\d{3}/(?:\d{3}/)?(\d+)\.jpg")
DIGITAL_IMAGE = re.compile(r"/data/smb/(?:resources/)?images/[\w./-]+")
# VIII B 150: the public museum-digital record links this exact asset, and the
# full-size SMB rendition was checked visually. The object detail is unpublished.
CHECKED_ASSETS = {"/data/smb/resources/images/201807/500w_06193809242.jpg": [3118339]}


def records(path):
    with path.open(encoding="utf-8") as source:
        for line in source:
            try:
                yield json.loads(line)
            except json.JSONDecodeError:
                continue  # An ongoing check may still be writing its final line.


def image_path(url):
    parsed = urlsplit(url or "")
    if parsed.scheme == "https" and parsed.netloc == "smb.museum-digital.de" and DIGITAL_IMAGE.fullmatch(parsed.path):
        return parsed.path
    return None


def asset_id(url):
    parsed = urlsplit(url or "")
    if parsed.scheme == "https" and parsed.netloc == "search.smb.museum":
        match = SEARCH_ASSET.fullmatch(parsed.path)
        if match:
            return int(match[1])
    return None


def unique_matches(matches):
    """Keep a path only when its matching records agree on the replacement."""
    grouped = {}
    for path, replacement in matches:
        grouped.setdefault(path, set()).add(replacement)
    return {path: replacements.pop() for path, replacements in grouped.items() if len(replacements) == 1}


def export(catalogue, history, current_urls=None):
    historical = unique_matches(
        (path, (asset,))
        for row in records(history)
        if row.get("status") == "ok" and row.get("source") == "search.smb.museum"
        and row.get("upgraded_from") == "museum-digital.de (untouched)"
        and (path := image_path(row.get("old_url"))) and (asset := asset_id(row.get("new_url")))
    )
    latest = {(row["inst"], row["link"]): row for row in records(catalogue)}
    checked = {
        path for row in latest.values()
        if (path := image_path(row.get("img")))
        and (row.get("status") == "ident_mismatch"
             or (row.get("status") == "ok" and asset_id(row.get("new_img"))))
    }
    official = unique_matches(
        (path, (asset, row.get("new_rights")))
        for row in latest.values()
        if row.get("status") == "ok" and (path := image_path(row.get("img")))
        and (asset := asset_id(row.get("new_img")))
    )
    images = {path: asset for path, asset in historical.items() if path not in checked}
    images.update(official)
    images.update(CHECKED_ASSETS)
    if current_urls is not None:
        current_paths = {image_path(url) for url in current_urls}
        images = {path: asset for path, asset in images.items() if path in current_paths}
    entries = [f"  {json.dumps(path)}: {json.dumps(images[path])}" for path in sorted(images)]
    OUTPUT.write_text("{\n" + ",\n".join(entries) + "\n}\n", encoding="utf-8")
    print(f"Exported {len(images)} replacements ({sum(len(item) == 2 for item in images.values())} from the current catalogue check).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalogue", type=Path, default=HERE / "reports/smb_search_links.jsonl")
    parser.add_argument("--history", type=Path, default=HERE / "smb_image_refetch_cache.jsonl")
    parser.add_argument("--current-urls", type=Path)
    args = parser.parse_args()
    current_urls = json.loads(args.current_urls.read_text(encoding="utf-8")) if args.current_urls else None
    export(args.catalogue, args.history, current_urls)


if __name__ == "__main__":
    main()

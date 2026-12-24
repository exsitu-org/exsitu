#!/usr/bin/env python3
"""
fetch_parismusees_images.py — the full-size image address of the Joconde records of Paris Musées (CC0)

POP links only a thumbnail of these; the museum's IIIF manifest names the full image. Reads one
manifest a second, keeps the address only (no image file) in data/joconde/parismusees_images.jsonl,
resumes from it and stops on HTTP 401, 403 or 429.

Usage: python sources/fetch_parismusees_images.py
"""
import http.client
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data" / "joconde"
OUT = DATA / "parismusees_images.jsonl"


def full_image(manifest):
    return manifest["sequences"][0]["canvases"][0]["images"][0]["resource"]["@id"]


def main():
    done = {json.loads(line)["reference"] for line in OUT.open(encoding="utf-8")} if OUT.exists() else set()
    todo = []
    for line in (DATA / "joconde_pages.jsonl").open(encoding="utf-8"):
        page = json.loads(line)
        manifest = next((u for u in page.get("images") or [] if u.endswith("/manifest")), None)
        if manifest and page["reference"] not in done and (page.get("credit") or "").startswith("CC0"):
            todo.append((page["reference"], manifest))
    print(f"{len(done)} done, {len(todo)} to read", flush=True)
    with OUT.open("a", encoding="utf-8") as out:
        for n, (reference, url) in enumerate(todo, 1):
            image = None
            try:
                request = urllib.request.Request(url, headers={"User-Agent": "museum-index/1.0"})
                with urllib.request.urlopen(request, timeout=60) as response:
                    image = full_image(json.load(response))
            except urllib.error.HTTPError as error:
                if error.code in (401, 403, 429):
                    sys.exit(f"Stopped: HTTP {error.code} at {url}")
                print(f"HTTP {error.code} {url}", flush=True)
            except (KeyError, IndexError, ValueError, OSError, http.client.HTTPException) as error:
                print(f"{type(error).__name__} {url}", flush=True)
            if image:
                out.write(json.dumps({"reference": reference, "image": image}) + "\n")
                out.flush()
            if n % 200 == 0:
                print(n, flush=True)
            time.sleep(1)
    print("Finished", flush=True)


if __name__ == "__main__":
    main()

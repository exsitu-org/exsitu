#!/usr/bin/env python3
"""
vhmml_library_images.py — pictures of vHMML manuscripts from the library that holds them. READ-ONLY, JSON only.

vHMML's own images may not be reused. Some libraries publish their own copy of the manuscript with a IIIF manifest that
states its rights. This reads those manifests (no image is downloaded) and lists, per record, the licence and one page.
Only libraries whose public image service was checked are read:
  Österreichische Nationalbibliothek  api.onb.ac.at
  Bayerische Staatsbibliothek         api.digitale-sammlungen.de
One request a second, answers cached in data/vhmml/iiif/; stops at 403 or 429.

Usage (from etl/):  python3 sources/vhmml_library_images.py --input vhmml_rr_fulldata.json
"""
import argparse
import html
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data" / "vhmml"
CACHE = DATA / "iiif"
HEADERS = {"User-Agent": "museum-index/1.0"}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def ask(url, follow=True):
    """(status, body or redirect target)"""
    time.sleep(1)
    opener = urllib.request.build_opener(*([] if follow else [NoRedirect]))
    try:
        with opener.open(urllib.request.Request(url, headers=HEADERS), timeout=60) as r:
            return r.status, r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            sys.exit(f"stopped: {e.code} at {url}")
        return e.code, e.headers.get("Location") or ""
    except OSError as e:
        return 0, str(e)


def urls(value):
    if isinstance(value, dict):
        return [u for v in value.values() for u in urls(v)]
    if isinstance(value, list):
        return [u for v in value for u in urls(v)]
    return [value.strip()] if isinstance(value, str) and value.startswith("http") else []


def manifest_url(url):
    """The IIIF manifest of a library link; None when the link is no digital copy of these two libraries."""
    found = re.search(r"(?:digital|viewer|data)\.onb\.ac\.at/(?:.*\W)?([0-9A-F]{8})\b", url)
    if found:
        return f"https://api.onb.ac.at/iiif/presentation/v3/manifest/{found[1]}"
    if re.match(r"https?://data\.onb\.ac\.at/dtl/\d+", url):   # a permanent address: read where it points, do not open it
        target = url.replace("http://", "https://")
        for _ in range(3):
            code, where = ask(target, follow=False)
            if code not in (301, 302, 303, 307, 308):
                return None
            if re.search(r"(?:digital|viewer)\.onb\.ac\.at", where):
                return manifest_url(where)
            target = where
        return None
    found = re.search(r"\b(bsb\d{8})\b", url)
    return f"https://api.digitale-sammlungen.de/iiif/presentation/v2/{found[1]}/manifest" if found else None


def plain(text):
    """Letters and digits only, in lower case, without leading zeros: "Cod. A. F. 041a Han" → "codaf41ahan"."""
    return re.sub(r"(?<!\d)0+(?=\d)", "", re.sub(r"[\W_]+", "", html.unescape(text)).lower())


def same_shelf_mark(shelf_mark, manifest):
    """Some links lead to another manuscript: the copy has to carry the record's shelf mark itself."""
    wanted = plain(shelf_mark or "")
    values = [v for m in manifest.get("metadata", []) for v in strings(m.get("value"))] + strings(manifest.get("label"))
    return bool(re.search(r"\d", wanted)) and any(
        re.search(re.escape(wanted) + r"(?!\d)", plain(re.sub(r"<[^>]+>", " ", v))) for v in values)


def strings(value):
    if isinstance(value, dict):
        return [s for v in value.values() for s in strings(v)]
    if isinstance(value, list):
        return [s for v in value for s in strings(v)]
    return [value] if isinstance(value, str) else []


def first(value):
    return value[0] if isinstance(value, list) else value


def picture(manifest):
    """(image address, fitted in 1000 px, rights) of one page; None without rights we know.
    Vienna names the page to show. Munich's preview is always the fifth scan, often a blank leaf: the middle one instead."""
    if manifest.get("license") == "https://creativecommons.org/publicdomain/mark/1.0/":
        pages = manifest["sequences"][0]["canvases"]
        image = pages[len(pages) // 2]["images"][0]["resource"]["service"]["@id"]
        return f"{image}/full/!1000,1000/0/default.jpg", manifest["license"]
    service = first(first(manifest["thumbnail"])["service"])
    image = service.get("id") or service["@id"]
    if image.startswith("https://api.onb.ac.at/"):
        return f"{image}/full/!1000,1000/0/default.jpg", "ÖNB Digital/Austrian National Library"
    return None


def cache_file(manifest):
    return CACHE / (re.sub(r"\W+", "_", manifest.split("//")[1]) + ".json")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", required=True, type=Path)
    args = parser.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    live = {int(re.search(r"view/(\d+)", r["geocoding_notes"])[1]): r
            for r in json.loads((DATA / "vhmml_objects.json").read_text(encoding="utf-8"))}
    done = CACHE / "links.json"
    links = json.loads(done.read_text()) if done.exists() else {}
    for record in json.loads(args.input.read_text(encoding="utf-8")):
        if record["id"] not in live:
            continue
        for url in urls(record.get("externalFacsimileUrls")):
            if not re.search(r"onb\.ac\.at|digitale-sammlungen\.de", url) or url in links.get(str(record["id"]), {}):
                continue
            manifest = manifest_url(url)
            links.setdefault(str(record["id"]), {})[url] = manifest
            done.write_text(json.dumps(links, indent=1))
            if manifest:
                file = cache_file(manifest)
                if not file.exists():
                    code, body = ask(manifest)
                    if code == 200:
                        file.write_text(body, encoding="utf-8")
                    else:
                        print("no manifest", code, manifest, flush=True)
    print(f"{len(links)} records with a link, {sum(any(v.values()) for v in links.values())} with a manifest address, "
          f"{len(list(CACHE.glob('*manifest*.json')))} manifests read")
    images, other = {}, []
    for number, found in links.items():
        for manifest in filter(None, found.values()):
            file, record = cache_file(manifest), live[int(number)]
            if number in images or not file.exists():
                continue
            content = json.loads(file.read_text(encoding="utf-8"))
            if not same_shelf_mark(record["inventory_number"], content):
                other.append((number, record["inventory_number"], strings(content.get("label"))[:1], manifest))
            elif found_picture := picture(content):
                images[number] = {"institution_name": record["institution_name"], "source_link": record["source_link"],
                                  "img_url": found_picture[0], "rights": found_picture[1], "manifest": manifest}
    (DATA / "vhmml_images.json").write_text(json.dumps(images, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(images)} records with a picture; {len(other)} links whose copy does not carry the shelf mark:")
    for row in other:
        print("  ", *row)


if __name__ == "__main__":
    main()

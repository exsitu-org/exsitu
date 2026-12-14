#!/usr/bin/env python3
"""
scrape_louvre.py — Musée du Louvre records from collections.louvre.fr.

Access: every record has a public JSON view (<ark>.json); /sitemap.xml lists all
records (501,032 on 2026-11-02). robots.txt disallows only /search/export (and image
files for AI crawlers); the search pages sit behind a bot check, which this script
never touches. Terms of use (collections.louvre.fr/page/cgu, 19 March 2026): record
texts are under the Etalab Open Licence (re-use with attribution: Musée du Louvre,
link, date of update); photographs are free only for listed museographic, scientific
and educational uses, with credit and permalink.

Scope: departments are not a reliable origin filter (Near Eastern Antiquities holds
Yecla in Spain, Greek/Roman holds Sousse, Alexandria and Izmir, Byzantium holds
Coptic Egypt), so every record except prints and drawings is fetched and scope is
decided later from the record's own places. Prints and drawings (Arts graphiques)
have their own id range (cl02…): European works on paper, without places.

Stages (each writes local files only, never the database):

  list    sitemap → etl/reports/louvre_arks.json (cl01… records; --include-prints for all)
  fetch   record JSON → JSONL cache, whole (etl/reports/louvre_records.jsonl), resumable:
          re-running skips records already cached. At most one request per second;
          a timeout or 5xx pauses 30 s (doubling, up to 15 min); a 403, a 429 or a
          bot-check page stops the run at once (the cache keeps what is done).
  status  progress, departments, records with a place / an image
  map     cache → louvre_objects.json (louvre_map.py): places (French → English, GeoNames
          points), dates, periods in English; --dry-run first, reviewed on a sample.

Usage (from etl/):
    python sources/scrape_louvre.py list
    python sources/scrape_louvre.py fetch [--limit 20]
    python sources/scrape_louvre.py status
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import Counter

ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # etl/
sys.path.insert(0, ETL)  # modules in etl/ itself and in its folders
HERE = ETL  # data, caches and reports stay in etl/
BASE = "https://collections.louvre.fr"
UA = {"User-Agent": "ExSitu-index (https://exsitu.org; indexer, links back to Louvre records)"}
ARKS = os.path.join(HERE, "reports", "louvre_arks.json")
CACHE = os.path.join(HERE, "reports", "louvre_records.jsonl")
MIN_INTERVAL = 1.0
MAX_BACKOFF = 900
def log(msg):
    print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {msg}", flush=True)


class Pace:
    def __init__(self):
        self.next_at = 0.0
        self.backoff = 0.0

    def wait(self):
        time.sleep(max(0.0, self.next_at - time.monotonic()))
        self.next_at = time.monotonic() + MIN_INTERVAL

    def failed(self, why):
        self.backoff = min(MAX_BACKOFF, max(30.0, self.backoff * 2))
        self.next_at = time.monotonic() + self.backoff
        log(f"{why}; pausing {self.backoff:.0f} s")


def stop(msg):
    log(f"{msg} — stopping (rate limit, block or bot check). Re-run later to resume.")
    sys.exit(2)


def get(url, pace):
    """Body bytes, None on 404; stops the run on a block."""
    for _attempt in range(8):
        pace.wait()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as resp:
                body = resp.read()
            pace.backoff = 0.0
            return body
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (403, 429):
                stop(f"HTTP {e.code} from {url}")
            pace.failed(f"HTTP {e.code} from {url}")
        except Exception as e:  # timeouts, resets
            pace.failed(f"{type(e).__name__} from {url}")
    stop(f"unreachable: {url}")


def cmd_list(args):
    pace = Pace()
    index = get(f"{BASE}/sitemap.xml", pace).decode()
    arks = set()
    for loc in re.findall(r"<loc>([^<]+)</loc>", index):
        arks.update(re.findall(r"https://collections\.louvre\.fr/ark:/53355/cl\d+", get(loc, pace).decode()))
    keep = sorted(a for a in arks if args.include_prints or "/cl01" in a)
    json.dump({"listed": time.strftime("%Y-%m-%d"), "total_in_sitemap": len(arks), "arks": keep}, open(ARKS, "w"))
    log(f"{len(arks)} records in the sitemap, {len(keep)} kept → {ARKS}")


def done_arks():
    done = set()
    if os.path.exists(CACHE):
        for line in open(CACHE, encoding="utf-8"):
            try:
                r = json.loads(line)
                if r.get("full") or r.get("status") == 404:  # early lines held a trimmed record
                    done.add(r["ark"])
            except (json.JSONDecodeError, KeyError):
                pass  # a line cut off by a stop; fetched again
    return done


def cmd_fetch(args):
    arks = json.load(open(ARKS))["arks"]
    done = done_arks()
    todo = [a for a in arks if a not in done]
    if args.limit:
        todo = todo[: args.limit]
    log(f"{len(arks)} records, {len(done)} cached, fetching {len(todo)}")
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    pace = Pace()
    with open(CACHE, "a", encoding="utf-8") as f:
        for n, ark in enumerate(todo, 1):
            body = get(ark + ".json", pace)
            if body is None:
                rec = {"ark": ark, "status": 404}
            else:
                try:
                    rec = {"ark": ark, "status": 200, "fetched": time.strftime("%Y-%m-%d"), "full": True,
                           "record": json.loads(body)}
                except json.JSONDecodeError:
                    stop(f"not JSON from {ark}.json (bot check page?): {body[:120]!r}")
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
            if n % 500 == 0:
                f.flush()
                log(f"{n}/{len(todo)} ({len(done) + n}/{len(arks)} in all)")
    log("done")


def cmd_status(_args):
    total = len(json.load(open(ARKS))["arks"]) if os.path.exists(ARKS) else 0
    last = {}  # the last line per record wins (early lines held a trimmed record)
    if os.path.exists(CACHE):
        for line in open(CACHE, encoding="utf-8"):
            try:
                r = json.loads(line)
                last[r["ark"]] = r
            except (json.JSONDecodeError, KeyError):
                continue
    recs = [r["record"] for r in last.values() if r.get("status") == 200]
    missing = sum(1 for r in last.values() if r.get("status") == 404)
    n = len(recs) + missing
    print(f"{n} of {total} fetched ({100 * n / max(total, 1):.1f}%), {missing} gone (404); "
          f"~{(total - n) / 86400:.1f} days left at 1 request/s")
    for dep, c in Counter(r.get("collection") for r in recs).most_common():
        part = [r for r in recs if r.get("collection") == dep]
        place = sum(1 for r in part if r.get("placeOfCreation") or r.get("placeOfDiscovery")
                    or r.get("provenance") or (r.get("index") or {}).get("place"))
        img = sum(1 for r in part if r.get("image"))
        print(f"  {c:>7}  {dep}  | with a place {place} | with an image {img}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="command", required=True)
    ls = sub.add_parser("list")
    ls.add_argument("--include-prints", action="store_true", help="also prints and drawings (cl02…)")
    fe = sub.add_parser("fetch")
    fe.add_argument("--limit", type=int, help="fetch at most this many records (sample run)")
    sub.add_parser("status")
    mp = sub.add_parser("map", help="cache -> louvre_objects.json (see louvre_map.py)")
    mp.add_argument("--gazetteer", default=os.path.join(HERE, "data", "gazetteer"))
    mp.add_argument("--dry-run", action="store_true", help="counts and samples, no objects file")
    mp.add_argument("--show", type=int, default=12)
    args = p.parse_args()
    if args.command == "map":
        from sources.louvre_map import cmd_map
        return cmd_map(args)
    {"list": cmd_list, "fetch": cmd_fetch, "status": cmd_status}[args.command](args)


if __name__ == "__main__":
    main()

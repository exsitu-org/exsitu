#!/usr/bin/env python3
"""
Places that museums name and Wikidata does not seem to have. READ-ONLY: no database, reports only.

"Not matched" is not "not there", so a site only gets onto this list when a full-text search of Wikidata, over labels
and aliases in every language, finds no item with a coordinate under any of its names within NEAR_KM of its point.
Names are compared without case and accents; the label as written and its historical names are searched. Nothing is
guessed: a hit nearby under the same name takes the site off the list and into "possible", for desk review.

Input: wikidata_match_places_phase_c.csv (status none, with a point). Output: etl/reports/places_not_in_wikidata.csv
(status absent / possible / failed). One request a second, cached; --limit N for the N sites with most records.
"""
import argparse
import csv
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # etl/
import wikidata.match_wikidata as mw  # noqa: E402

NEAR_KM = 50.0
COLUMNS = ["country", "site", "records", "lat", "lon", "historical_names", "status", "nearby_items"]


def names_of(r):
    out = []
    for n in [r["site_or_name"], *r["historical_names"].split("; ")]:
        n = re.sub(r"\s*\(.*?\)\s*|\?|\"", " ", n).strip(" ,")
        if n and mw.fold(n) not in {mw.fold(x) for x in out} | {mw.fold(r["country"])}:
            out.append(n)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()
    http = mw.Http(network=True)
    with open(mw.REPORTS / "wikidata_match_places_phase_c.csv", encoding="utf-8") as fh:
        rows = [r for r in csv.DictReader(fh) if r["confidence"] == "none" and r["ex_situ_lat"]]
    rows.sort(key=lambda r: -int(r["object_count"]))
    out = []
    for i, r in enumerate(rows[:args.limit or None]):
        near, failed = [], False
        for n in names_of(r):
            # near: a geographic filter of the search index itself, any language, any word form of the name
            q = f'"{n}" nearcoord:{int(NEAR_KM)}km,{float(r["ex_situ_lat"]):.5f},{float(r["ex_situ_lon"]):.5f}'
            res = http.api(action="query", list="search", srsearch=q, srlimit=10, srprop="titlesnippet")
            if res is None:
                failed = True
                continue
            near += [h["title"] for h in res["query"]["search"] if h["title"] not in near]
        out.append(dict(country=r["country"], site=r["site_or_name"], records=r["object_count"], lat=r["ex_situ_lat"], lon=r["ex_situ_lon"],
                        historical_names=r["historical_names"], status="possible" if near else "failed" if failed else "absent",
                        nearby_items=" ".join(near)))
        if i % 200 == 0:
            print(i, Counter(o["status"] for o in out), file=sys.stderr, flush=True)
    with open(mw.REPORTS / "places_not_in_wikidata.csv", "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(out)
    for s in ("absent", "possible", "failed"):
        x = [o for o in out if o["status"] == s]
        print(f"{s}: {len(x):,} sites, {sum(int(o['records']) for o in x):,} records")


if __name__ == "__main__":
    main()

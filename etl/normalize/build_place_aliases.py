#!/usr/bin/env python3
"""
Names of our places in every language, for search only ("Kudüs" finds Jerusalem, "Halep" Aleppo).

Each site label and country in the database is matched to GeoNames by name AND distance to our
own point; the names GeoNames lists for that entry become search aliases. Labels on screen, raw
place names and the database do not change. Run after an import, then commit the result.

    python3 normalize/build_place_aliases.py            # report only
    python3 normalize/build_place_aliases.py --apply    # writes backend/src/place-aliases.json

GeoNames data: CC BY 4.0, https://www.geonames.org
"""
import argparse
import io
import json
import math
import os
import re
import sys
import unicodedata
import zipfile
from collections import Counter, defaultdict

ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ETL)
from audit.audit_places import get_conn

GAZETTEER = os.path.join(ETL, "data", "gazetteer", "allcountries", "allCountries.zip")
OUT = os.path.join(ETL, "..", "backend", "src", "place-aliases.json")
TOWN_KM, REGION_KM = 25, 200  # a region's point can lie far from ours
COMMON = 30  # an alias that titles use this often elsewhere is a word, not only a place
# GeoNames features that are the place itself, not a hotel or station named after it.
KINDS = {"P": TOWN_KM, "A": REGION_KM, "L": REGION_KM, "T": REGION_KM, "H": REGION_KM}
RUINS = {"ANS", "RUIN", "HSTS", "ARCH"}


def key(text):
    """Same folding as placeKey in backend/src/api/museum-object/services/place-aliases.js."""
    text = unicodedata.normalize("NFKD", text.strip().lower().replace("ı", "i").replace("ß", "ss"))
    text = "".join(c for c in text if unicodedata.category(c)[0] != "M")
    return re.sub(r"[\s\-‐-―'’‘`ʻʼʿʾ.]+", " ", text).strip()


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(min(1, math.sqrt(h)))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    conn = get_conn()
    with conn.cursor() as cur:
        cur.execute("""
            SELECT country_en, regexp_replace(COALESCE(NULLIF(BTRIM(place_name_normalized), ''), city_en), '\\?$', ''),
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY COALESCE(manual_latitude, latitude)),
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY COALESCE(manual_longitude, longitude)), count(*)
            FROM museum_objects WHERE published_at IS NOT NULL AND NULLIF(BTRIM(country_en), '') IS NOT NULL
              AND COALESCE(manual_latitude, latitude) IS NOT NULL
            GROUP BY 1, 2""")
        rows = [r for r in cur.fetchall() if r[1]]
        cur.execute("SELECT title FROM museum_objects WHERE published_at IS NOT NULL AND title IS NOT NULL")
        title_words = Counter()
        for (title,) in cur:
            title_words.update(set(key(re.sub(r"[^\w\s'’-]", " ", title)).split()))
    conn.close()

    countries = sorted({r[0] for r in rows})
    wanted = defaultdict(list)  # name key -> [(country, site, point)]
    for country, site, lat, lon, _ in rows:
        if site != country:
            # "Al-Shirqat (Assur)": the present name decides.
            wanted[key(re.sub(r"\s*\(.*\)$", "", site))].append((country, site, (lat, lon)))
    by_country = {key(c): c for c in countries}
    best, best_country = {}, {}
    with zipfile.ZipFile(GAZETTEER) as z, z.open("allCountries.txt") as raw:
        f = io.TextIOWrapper(raw, encoding="utf-8")
        for line in f:
            p = line.rstrip("\n").split("\t")
            kind, code = p[6], p[7]
            reach = KINDS.get(kind) or (TOWN_KM if code in RUINS else None)
            if not reach:
                continue
            names = [p[1], p[2], *p[3].split(",")]
            keys = {key(n) for n in names if n}
            population = int(p[14] or 0)
            if code.startswith("PCL"):
                for k in keys & by_country.keys():
                    if population >= best_country.get(by_country[k], (-1,))[0]:
                        best_country[by_country[k]] = (population, names)
                continue
            for k in keys & wanted.keys():
                for country, site, point in wanted[k]:
                    d = km(point, (float(p[4]), float(p[5])))
                    if d > reach:
                        continue
                    # The entry named exactly so beats one that only lists the name; towns beat
                    # regions; then the larger, then the nearer.
                    rank = (k in (key(p[1]), key(p[2])), kind == "P", population, -d)
                    if rank > best.get((country, site), ((False, False, -1, 0),))[0]:
                        best[country, site] = (rank, names)

    aliases = defaultdict(set)
    def add(names, own, target):
        for name in names:
            k = key(name)
            # Airport codes, and what the plain search already finds.
            if len(k) < (3 if k.isascii() else 2) or k == own or (name.isupper() and name.isascii() and len(name) <= 4):
                continue
            aliases[k].add(target)
    for (country, site), (_, names) in best.items():
        add(names, key(site), (country, site))
    for country, (_, names) in best_country.items():
        add(names, key(country), (country, None))

    # Inside a longer search ("vase Halep") an alias must not be an ordinary word of the titles.
    out = {}
    for k, targets in sorted(aliases.items()):
        whole_only = " " not in k and (len(k) < (4 if k.isascii() else 2) or title_words[k] >= COMMON)
        out[k] = {"places": [[c] if s is None else [c, s] for c, s in sorted(targets, key=lambda t: (t[1] is not None, t[0], t[1] or ""))]}
        if whole_only:
            out[k]["whole"] = 1
    sites = {(r[0], r[1]) for r in rows if r[1] != r[0]}
    n = {(r[0], r[1]): r[4] for r in rows}
    print(f"sites {len(sites)}, matched {len(best)}; artifacts on matched sites "
          f"{sum(n[s] for s in best)} of {sum(n[s] for s in sites)}; countries {len(best_country)} of {len(countries)}")
    print(f"aliases {len(out)}, only as the whole search {sum('whole' in v for v in out.values())}, "
          f"naming several places {sum(len(v['places']) > 1 for v in out.values())}")
    print("countries without a match:", [c for c in countries if c not in best_country])
    print("largest sites without a match:", [s for s in sorted(sites - best.keys(), key=lambda s: -n[s])[:40]])
    for w in ("Kudüs", "Halep", "Bergama", "Şam", "القاهرة", "Constantinople", "Selanik", "İsfahan", "Egipto", "北京", "Theben", "Nice"):
        print(" ", w, out.get(key(w)))
    if args.apply:
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        # One line per place: [country, site or null, names used anywhere, names only as the whole search].
        lines = defaultdict(lambda: ([], []))
        for k, v in out.items():
            for place in v["places"]:
                lines[tuple(place)]["whole" in v].append(k)
        with open(OUT, "w", encoding="utf-8") as f:
            f.write("[\n" + ",\n".join(
                json.dumps([p[0], p[1] if len(p) > 1 else None, "|".join(a), "|".join(w)], ensure_ascii=False, separators=(",", ":"))
                for p, (a, w) in sorted(lines.items())) + "\n]\n")
        print("wrote", os.path.relpath(OUT, ETL), os.path.getsize(OUT) // 1024, "KB")


if __name__ == "__main__":
    main()

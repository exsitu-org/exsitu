#!/usr/bin/env python3
"""
Records that have a place name but no English label and no country: read the country or
region the museum itself names in it. For every museum; run after each import, before
split_origin_places.py.

  one country      "New Britain, Papua New Guinea": that country; the label is the first other
                   name in the text that resolves inside it, else the country
  several          "Kenya,Tanganyika": shown at each of them (museum_object_origins)
  a region         "Borneo (uncertain)": a place of its own (region_points.py), "Borneo?"
Everything else is left as it is and listed: nothing is guessed. Rivers, lakes, coasts and
empires that carry a country's name ("Niger River", "Lake Tanganyika") do not name it.
Records naming Israel or Palestine are left for UN usage (normalize_origin_points.py).
place_name is never changed, review_status = 'verified' never touched.

Run from etl/:
  python3 normalize/place_unlabelled.py                            # dry run
  python3 normalize/place_unlabelled.py --apply --backup old.json
  python3 normalize/place_unlabelled.py --undo old.json
"""
import argparse
import json
import os
import re
import sys
from collections import Counter

ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ETL)
from normalize.museum_path import FRENCH, NOT_COMPARED
from normalize.region_points import REGIONS
from normalize.split_origin_places import Places, get_conn

TAG = "[place-unlabelled] country or region named in the museum's own text"
FIELDS = ["place_name_normalized", "country_en", "manual_latitude", "manual_longitude", "geocoding_notes"]
UNCERTAIN = re.compile(r"\(\s*(?:uncertain|\?|probably|possibly)\s*\)|\?", re.IGNORECASE)

# Former and foreign names of one present-day country. "Soudan" is not here: in French
# records it is often today's Mali. Neither is "Congo" alone (two countries).
NAMES = {
    "Dahomey": "Benin", "Zaire": "Democratic Republic of the Congo", "Belgian Congo": "Democratic Republic of the Congo",
    "Democratic Republic of Congo": "Democratic Republic of the Congo", "Republic of Congo": "Republic of the Congo",
    "Swaziland": "Eswatini", "Tanganyika": "Tanzania", "Gold Coast": "Ghana", "Upper Volta": "Burkina Faso",
    "Northern Rhodesia": "Zambia", "Southern Rhodesia": "Zimbabwe", "Nyasaland": "Malawi", "Burma": "Myanmar",
    "Ceylon": "Sri Lanka", "Siam": "Thailand", "Persia": "Iran", "Southern Sudan": "South Sudan", "Südsudan": "South Sudan",
    "British New Guinea": "Papua New Guinea", "Territory of New Guinea": "Papua New Guinea", "New Britain": "Papua New Guinea",
    "New Ireland": "Papua New Guinea", "Irian Jaya": "Indonesia", "West Papua": "Indonesia", "Dutch New Guinea": "Indonesia",
    "East Kalimantan": "Indonesia", "West Java": "Indonesia", "Sarawak": "Malaysia", "Sabah": "Malaysia",
    "Malaisie": "Malaysia", "Iles Salomon": "Solomon Islands", "Îles Salomon": "Solomon Islands", "Tanzanie": "Tanzania",
    "Tunesien": "Tunisia", "Marocco": "Morocco", "Marokko": "Morocco", "Türkei": "Turkey", "Yunnan": "China",
    "Ivory Coast": "Côte d'Ivoire", "Hawaiian Islands": "United States", "French Sudan": "Mali", "Haute Volta": "Burkina Faso", "Portugese Guinea": "Guinea-Bissau", "Portuguese Guinea": "Guinea-Bissau", "Tibet": "China",
    "Gambia": "The Gambia", "Tahiti": "French Polynesia", "Society Islands": "French Polynesia", "Austral Islands": "French Polynesia",
    "Marquesas Islands": "French Polynesia", "Iles Marquises": "French Polynesia", "Fidji": "Fiji", "Pennsylvania": "United States",
    "Washington D.C.": "United States", "Guyane française": "French Guiana", "Cape of Good Hope": "South Africa", "Fujian": "China",
}
# Names that are drawn at their own point, not the middle of their country.
POINTS = {
    "Hawaiian Islands": ("Hawaii", "United States", 21.5, -158.0, "the index: Hawaii (United States)"),
    "Iles Marquises": ("Marquesas Islands", "French Polynesia", -9.31899, -139.61426, "the index: Marquesas Islands (French Polynesia)"),
    "Tibet": ("Tibet", "China", REGIONS["Tibet"][0], REGIONS["Tibet"][1], "region_points: Tibet"),
}
# With a country beside them these are a second place, not the area around it.
BESIDE = {"Nubia", "Kurdistan", "Phoenicia", "Samoa Islands"}
# "Greece" in these is a style or a period, not the country the place is in.
NOT_GREECE = re.compile(r"Gr(?:eece|èce).*(?:Alexandria|Myrina|Lycia|Sicily|Asie Mineure)")
REGION_NAMES = {
    "Congo": "Congo Basin", "Pacific Islands": "Oceania", "Malay Archipelago": "Maritime Southeast Asia",
    "Insular Southeast Asia": "Maritime Southeast Asia", "New Guinea Area": "New Guinea", }
BROAD = {"Africa", "Asia", "Europe", "Oceania", "Americas", "Polynesia", "Melanesia", "Micronesia"}
MASK = re.compile(r"\b(?:Lake|Gulf of|Sea of|South) (?:Georgia|[A-Z][a-z]+(?= Lake\b)|Chad|Tanganyika|Guinea|Oman|Malawi|Japan)\b|"
                  r"\b(?:Niger|Congo|Senegal|Gambia|Jordan|Ubangi) (?:River|Delta|Valley|Basin)\b|\bGuinea Coast\b|\bNew (?:Mexico|Guinea)\b|"
                  r"\bUpper Guinea\b|\b(?:Mali|Ghana|Benin) (?:Empire|Kingdom)\b|\bChina Sea\b|\bIndia Company\b|\bSamoa Islands\b|\bUnited Kingdom\b")


def read(raw, places):
    """(countries, region, elements, hedged) named in a museum's own text."""
    hedged = bool(UNCERTAIN.search(raw))
    text = re.sub(r"\s+", " ", UNCERTAIN.sub("", raw).replace("\\,", " "))
    elements = [e for e in (re.sub(r"\([^()]*\)", "", p).strip(" .") for p in re.split(r"[,;/]", text)) if e]
    countries, rest = [], text
    known = {**{c: c for c in places.country_by_key.values()}, **{k: v for k, v in FRENCH.items() if k != "Soudan"}, **NAMES}
    for name in sorted(NAMES, key=len, reverse=True):     # before the mask: "British New Guinea"
        hit = None if re.search(rf"\bLake {re.escape(name)}\b", rest) else re.search(rf"(?<![\w-]){re.escape(name)}(?![\w-])", rest)
        if hit:
            countries.append((hit.start(), NAMES[name]))
            rest = rest[:hit.start()] + " " * len(name) + rest[hit.end():]
    rest = MASK.sub(lambda m: " " * len(m[0]), re.sub(r"Papua New Guinea", "Papua_New_Guinea", rest))
    for name in sorted(known, key=len, reverse=True):
        if known[name] in REGIONS:
            continue
        hit = re.search(rf"(?<![\w-]){re.escape(name).replace(chr(92) + ' ', ' ')}(?![\w-])", rest.replace("_", " ") if name == "Papua New Guinea" else rest)
        if hit:
            countries.append((hit.start(), known[name]))
            rest = rest[:hit.start()] + " " * len(name) + rest[hit.end():]
    found = list(dict.fromkeys(c for _, c in sorted(countries)))
    regions = list(dict.fromkeys(r for r in (REGION_NAMES.get(e, e if e in REGIONS else None) for e in elements) if r))
    return found, regions, elements, hedged


def plan(cur):
    places = Places(cur)
    cur.execute("""SELECT id, institution_name, source_link, place_name, place_name_normalized, country_en,
                          manual_latitude, manual_longitude, geocoding_notes
                   FROM museum_objects m
                   WHERE published_at IS NOT NULL AND COALESCE(review_status, '') <> 'verified'
                     AND NULLIF(BTRIM(place_name), '') IS NOT NULL AND BTRIM(place_name) <> 'N/A'
                     AND NULLIF(BTRIM(COALESCE(place_name_normalized, city_en)), '') IS NULL AND NULLIF(BTRIM(country_en), '') IS NULL
                     AND COALESCE(manual_latitude, latitude) IS NULL AND place_name !~* '\\mor\\M'
                     AND NOT EXISTS (SELECT 1 FROM museum_object_origins o WHERE o.object_id = m.id)
                   ORDER BY id""")
    columns = [c[0] for c in cur.description]
    one, several, left, memo = [], [], Counter(), {}
    for row in (dict(zip(columns, r)) for r in cur.fetchall()):
        raw = row["place_name"]
        if raw not in memo:
            memo[raw] = decide(raw, places)
        kind, value = memo[raw]
        if kind == "left":
            left[(row["institution_name"], raw)] += 1
        else:
            (one if kind == "one" else several).append((row, value))
    return one, several, left


def decide(raw, places):
    countries, regions, elements, hedged = read(raw, places)
    doubt = "?" if hedged else ""
    if NOT_COMPARED & set(countries) or "made in" in raw or "Kingdom" in raw and countries or "Sudan Region" in raw or NOT_GREECE.search(raw) \
            or countries and BESIDE & set(regions):
        return "left", None
    if len(countries) == 2 and "Mali" in countries and "Sudan" in countries:
        return "left", None                               # the former French Sudan is Mali
    # A second place this script cannot read must not be dropped: "Greece, Alexandria".
    own = {c for c in countries} | {"Africa", "Asia", "Europe"}
    for element in elements:
        known = places.index_site(element, None)
        if known and known[1] not in own and known[1] not in REGIONS and not (regions and not countries):
            return "left", None
    several_named = re.search(r"\b(?:ou|et|or|and|und|oder)\b", raw) or (";" in raw and "(" not in raw)
    if len(countries) + len(set(regions) - set(BROAD)) < 2 and several_named:
        return "left", None
    if len(regions) > 1 and not countries and "New Guinea" not in regions and len(set(regions) - set(BROAD)) != 1:
        return "left", None
    if len(countries) > 1:
        points = [next((p for n, p in POINTS.items() if n in raw and p[1] == c), None) or places.resolve(c, None)[0] for c in countries]
        if not all(points):
            return "left", None
        return "several", [(p[0] + doubt, p[1], p[2], p[3], p[4]) for p in points]
    if countries:
        country = countries[0]
        for name, p in POINTS.items():
            if name in raw:
                return "one", (p[0] + doubt, *p[1:])
        # The narrowest name the index or GeoNames knows inside that country.
        for element in elements:
            if places.country(element) or element in NAMES or element in FRENCH or element in REGIONS or element in REGION_NAMES:
                continue
            found = places.index_site(element, country)
            if found and found[1] == country:
                return "one", (found[0].rstrip("?") + doubt, *found[1:])
        found = places.resolve(country, None)[0]
        return ("one", (found[0] + doubt, *found[1:])) if found else ("left", None)
    if regions:
        narrow = [r for r in regions if r not in BROAD]
        name = "New Guinea" if "New Guinea" in regions else narrow[0] if narrow else regions[0]
        if name:
            lat, lon, source, country = REGIONS[name]
            return "one", (name + doubt, country or name, lat, lon, f"region_points: {source}")
    return "left", None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--backup")
    ap.add_argument("--undo", metavar="BACKUP")
    args = ap.parse_args()
    if args.apply and not args.backup:
        ap.error("--apply needs --backup")
    conn = get_conn()
    cur = conn.cursor()
    if args.undo:
        old = json.load(open(args.undo, encoding="utf-8"))
        for row in old["rows"]:
            cur.execute(f"UPDATE museum_objects SET {', '.join(f'{f} = %s' for f in FIELDS)} WHERE id = %s AND source_link IS NOT DISTINCT FROM %s",
                        [row[f] for f in FIELDS] + [row["id"], row["source_link"]])
        cur.execute("DELETE FROM museum_object_origins WHERE object_id = ANY(%s) AND source LIKE %s", (old["split"], f"%{TAG[:18]}%"))
        conn.commit()
        print(f"restored {len(old['rows'])} rows, removed the points of {len(old['split'])}")
        return
    one, several, left = plan(cur)
    for title, rows in (("one place", [(r["place_name"], f"{v[0]} [{v[1]}] {v[2]:.2f},{v[3]:.2f}") for r, v in one]),
                        ("several places", [(r["place_name"], " | ".join(f"{p[0]} [{p[1]}]" for p in v)) for r, v in several])):
        print(f"\n== {title}: {len(rows)} records")
        for (raw, now), n in Counter(rows).most_common():
            print(f"  {n:5d}  {raw[:110]}  →  {now}")
    print(f"\n== left as they are: {sum(left.values())} records, {len(left)} names")
    for (inst, raw), n in left.most_common(60):
        print(f"  {n:5d}  {raw[:90]}  ({inst})")
    if not args.apply:
        print("Dry run: nothing written.")
        return
    with open(args.backup, "x", encoding="utf-8") as f:
        json.dump({"rows": [{k: r[k] for k in ("id", "source_link", *FIELDS)} for r, _ in one],
                   "split": [r["id"] for r, _ in several]}, f, ensure_ascii=False, default=float)
    for row, (label, country, lat, lon, source) in one:
        note = f"{TAG}; {source}; desk review, not verified"
        cur.execute("UPDATE museum_objects SET place_name_normalized = %s, country_en = %s, manual_latitude = %s, manual_longitude = %s, geocoding_notes = %s WHERE id = %s",
                    (label, country, lat, lon, f"{row['geocoding_notes']} | {note}" if row["geocoding_notes"] else note, row["id"]))
    for row, points in several:
        for ordinal, (label, country, lat, lon, source) in enumerate(points, start=1):
            cur.execute("""INSERT INTO museum_object_origins (object_id, ordinal, label, country_en, latitude, longitude, source)
                           VALUES (%s, %s, %s, %s, %s, %s, %s)""", (row["id"], ordinal, label, country, lat, lon, f"{source} {TAG}"))
    conn.commit()
    print(f"Wrote {len(one)} + {len(several)} records; old values in {args.backup}. Next: SELECT refresh_geospatial_views();")


if __name__ == "__main__":
    main()

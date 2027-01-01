#!/usr/bin/env python3
"""
scrape_vhmml.py — manuscripts from outside western Europe and North America that are held there, from vHMML

Source: the full metadata export of vHMML Reading Room (Hill Museum & Manuscript Library), a file the
user downloads from vhmml.org; metadata CC BY 4.0. Nothing is fetched: vhmml.org's robots.txt does not
allow it. Images on vHMML are not reusable, so records carry no picture (inventory-number cards).

A record is kept when a part of it has a country of origin outside the regions above and its library lies
inside them. Left out: a bookseller's stock, private libraries, microfilm copies (vhmml_places.json,
"left_out"), copies that European visitors made for themselves ("left_out_makers"), printed books, and manuscripts that are not "In situ" (missing, sold).

source_link: the library's own page of the manuscript where vHMML names one that belongs to this
manuscript alone; otherwise vHMML's persistent address (w3id.org).
Origin: vHMML's own words in place_name; label and point from vhmml_places.json (desk review). A town
without a certain match stays at its country. vHMML's "uncertain" becomes a trailing "?".
Parts from several countries are not decided here: they go to the review file.
maker: scribe or artist when vHMML names one. Former owners are in the source and are never read.

Writes JSON only, never the database.

Usage (from etl/):
    python3 -I sources/scrape_vhmml.py --input /path/vhmml_rr_fulldata.json --dry-run --limit 20
    python3 -I sources/scrape_vhmml.py --input /path/vhmml_rr_fulldata.json
"""

import argparse
import csv
import html
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
NOTE_TAG = "[vhmml]"
WEST = set("Austria|Malta|Germany|Spain|United States|Italy|Portugal|Switzerland|Great Britain|Sweden|Ireland|France|"
           "Netherlands|Belgium|England|Vatican City|Denmark|Norway|Finland|Canada|Australia|Hungary|Poland|Czech Republic|"
           "Slovenia|Slovakia|Croatia|Luxembourg|Scotland|Wales".split("|"))
# Origins as vHMML writes them → the index's country name. Anything else is no country outside the West.
COUNTRIES = {c: c for c in (
    "Afghanistan|Albania|Algeria|Angola|Armenia|Azerbaijan|Bahrain|Bosnia and Herzegovina|Brazil|Bulgaria|China|Cyprus|Egypt|"
    "Eritrea|Ethiopia|Georgia|Greece|India|Indonesia|Iran|Iraq|Japan|Kosovo|Lebanon|Mali|Mexico|Morocco|Nigeria|"
    "North Macedonia|Pakistan|Palestine|Peru|Romania|Russia|Saudi Arabia|Serbia|Sudan|Syria|Tanzania|Tunisia|Turkey|"
    "Ukraine|Uzbekistan|Yemen").split("|")}
COUNTRIES.update({"Persia": "Iran", "Eastern Turkey": "Turkey", "Monténégro": "Montenegro", "Crimea": "Ukraine", "Crimean": "Ukraine"})
MAKERS = {"Scribe", "Artist"}


def name(value):
    return ((value or {}).get("name") or "").strip() if isinstance(value, dict) else (value or "").strip()


def text(value):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html.unescape(value or ""))).strip()


def origins(record):
    """[(country, town, region, uncertain, country as written)] of the parts from outside the West, each once."""
    found = []
    for part in record.get("parts") or []:
        written = name(part.get("countryOfOrigin"))
        if written in COUNTRIES:
            town = name(part.get("cityOfOrigin"))
            doubt = bool(part.get("countryOfOriginUncertain") or (town and part.get("cityOfOriginUncertain")))
            origin = (COUNTRIES[written], town, name(part.get("regionOfOrigin")), doubt, written)
            if origin not in found:
                found.append(origin)
    return found


def own_pages(record, library):
    links = (record.get("externalFacsimileUrls") or []) + (record.get("externalBibliographyUrls") or [])
    urls = [(link.get("url") or "").strip() for link in links]
    return [u for start in library["own_pages"] for u in urls if re.sub(r"^https?://(www\.)?", "", u).startswith(start)]


def dates(record):
    """(text, earliest, latest) over the parts that are dated."""
    spans, doubt = [], False
    for part in record.get("parts") or []:
        start, end = part.get("beginDate"), part.get("endDate") or part.get("beginDate")
        if start:
            spans.append((int(start), int(end)))
            doubt |= bool(part.get("centuryUncertain")) and not part.get("datePreciseYear")
    if not spans:
        return None, None, None
    start, end = min(s for s, _ in spans), max(e for _, e in spans)
    return (str(start) if start == end else f"{start}–{end}") + ("?" if doubt else ""), start, end


def title(record):
    for part in record.get("parts") or []:
        for item in part.get("contents") or []:
            found = text(item.get("provisionalTitle")) or text(name(item.get("uniformTitle"))) or text(item.get("titleNs"))
            if found:
                return found
    return next((name(g) for g in record.get("genres") or [] if name(g)), None)


def maker(record):
    people = []
    for part in record.get("parts") or []:
        for person in part.get("partContributors") or []:
            if person.get("type") in MAKERS and name(person.get("contributor")) and name(person["contributor"]) not in people:
                people.append(name(person["contributor"]))
    return "; ".join(people) or None


def hmml_number(record):
    """HMML's own number, for a manuscript whose library gives no shelf mark: "HMML PCA 00001"."""
    number = text(record.get("hmmlProjectNumber"))
    return (number if number.startswith("HMML") else f"HMML {number}") if number else None


def split_shared_marks(rows):
    """One shelf mark for manuscripts of different places ("Arca Frag.", a box of fragments): HMML's number tells them
    apart. Records of one mark, place and date are parts of one manuscript and stay as they are. rows: [(record, raw)]"""
    places = defaultdict(set)
    for r, _ in rows:
        places[r["institution_name"], r["inventory_number"]].add((r["country_en"], r["object_date"]))
    for r, raw in rows:
        if r["inventory_number"] and len(places[r["institution_name"], r["inventory_number"]]) > 1 and text(raw.get("hmmlProjectNumber")):
            r["inventory_number"] += f" ({hmml_number(raw)})"


def map_record(record, library, origin, table, page):
    country, town, region, doubt, written = origin
    place = table["places"].get(f"{country}|{town}") if town else table["regions"].get(f"{country}|{region}")
    if place and "country" in place:
        country, place = place["country"], None
    mark = "?" if doubt else ""
    shown, start, end = dates(record)
    return {
        "object_id": record["id"],
        "title": title(record),
        "img_url": None,
        "source_link": page or record["PURL"],
        "institution_name": library["name"],
        "institution_place": f"{library['city']}, {library['country']}",
        "institution_city_en": library["city"],
        "institution_country_en": library["country"],
        "institution_latitude": library["latitude"],
        "institution_longitude": library["longitude"],
        "inventory_number": text(record.get("shelfMark")) or hmml_number(record),
        "place_name": ", ".join(p for p in (town, region, written) if p) + mark,
        "place_name_normalized": (place["label"] if place else country) + mark,
        "city_en": place["label"] + mark if place else None,
        "country_en": country,
        "latitude": place["latitude"] if place else None,
        "longitude": place["longitude"] if place else None,
        "historical_name": (place or {}).get("historical_name") or None,
        "geocoder_source": "desk review" if place else None,
        "geocoding_status": "ok",
        "geocoding_notes": f"{NOTE_TAG} origin and date: vHMML {record['PURL']} (HMML, CC BY 4.0)"
                           + (f"; point: {place['point']}" if place else "; country only")
                           + ("; vHMML marks the origin as uncertain" if doubt else ""),
        "object_date": shown,
        "object_date_earliest": start,
        "object_date_latest": end,
        "maker": maker(record),
    }


def main():
    parser = argparse.ArgumentParser(description="Map the vHMML metadata export to exsitu records (JSON only)")
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", type=Path, default=HERE.parent / "data" / "vhmml" / "vhmml_objects.json")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    table = json.loads((HERE / "vhmml_places.json").read_text(encoding="utf-8"))
    libraries, places = table["libraries"], table["places"]
    scope, why, review, no_town = [], Counter(), [], Counter()
    for record in json.loads(args.input.read_text(encoding="utf-8")):
        found = origins(record) if name(record.get("country")) in WEST else []
        if not found:
            continue
        library = name(record.get("repository"))
        if library in table["left_out"]:
            why[table["left_out"][library]] += 1
        elif record.get("objectType") != "MANUSCRIPT":
            why["printed, or manuscript and print bound together"] += 1
        elif record.get("currentStatus") != "In situ":
            why[f"status {record.get('currentStatus')}"] += 1
        elif any(m in table["left_out_makers"] for m in (maker(record) or "").split("; ")):
            why["copied by a European visitor"] += 1
        elif library not in libraries:
            why[f"library not in vhmml_places.json: {library}"] += 1
        elif len({o[0] for o in found}) > 1:
            why["parts from several countries (review)"] += 1
            review.append((record["PURL"], library, record.get("shelfMark"), "; ".join(f"{o[1]}, {o[4]}".strip(", ") for o in found)))
        else:
            towns = {o[1] for o in found if o[1]}
            if len(towns) > 1:  # several towns of one country: the country
                origin = (found[0][0], "", "", any(o[3] for o in found), found[0][4])
            else:
                origin = next((o for o in found if o[1]), found[0])
            if origin[1] and f"{origin[0]}|{origin[1]}" not in places:
                no_town[f"{origin[1]}, {origin[0]}"] += 1
            scope.append((record, libraries[library], origin))

    used = Counter(u for record, library, _ in scope for u in set(own_pages(record, library)))
    records = []
    for record, library, origin in scope[:args.limit]:
        page = next((u for u in own_pages(record, library) if used[u] == 1), None)
        records.append(map_record(record, library, origin, table, page))
    split_shared_marks([(mapped, record) for mapped, (record, _, _) in zip(records, scope)])
    links = [r["source_link"] for r in records]
    assert len(links) == len(set(links)), "duplicate source_link"

    print(f"{len(records)} manuscripts in {len({r['institution_name'] for r in records})} libraries")
    for reason, n in why.most_common():
        print(f"{n:6}  left out: {reason}")
    print(f"{sum('w3id.org' not in u for u in links)} link to the library's own page, {sum('w3id.org' in u for u in links)} to vHMML")
    print(f"{sum(bool(r['city_en']) for r in records)} with a town, {sum(r['place_name'].endswith('?') for r in records)} uncertain, "
          f"{sum(bool(r['object_date']) for r in records)} dated, {sum(not r['inventory_number'] for r in records)} without a shelf mark, "
          f"{sum(bool(r['maker']) for r in records)} with a scribe or artist")
    print("town not placed:", dict(no_town))
    if args.dry_run:
        for record in records[:20]:
            print(json.dumps(record, ensure_ascii=False))
        return
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(records, ensure_ascii=False, indent=1), encoding="utf-8")
    with (args.output.parent / "vhmml_review.csv").open("w", encoding="utf-8", newline="") as f:
        csv.writer(f).writerows([("vhmml", "library", "shelf_mark", "origins"), *review])
    print(f"wrote {args.output}")


if __name__ == "__main__":
    main()

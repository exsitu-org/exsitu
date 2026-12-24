#!/usr/bin/env python3
"""
louvre_map.py — the `map` stage of scrape_louvre.py: record cache → museum_objects JSON.

Reads etl/reports/louvre_records.jsonl (the last line per record wins) and writes
louvre_objects.json (+ louvre_flagged.json, louvre_unresolved_places.csv,
louvre_unresolved_periods.csv). Local files only; the database is never touched
(import_louvre.py does that, later, after review).

What it does (all desk review, nothing verified):
  Places   The record's own place fields, in this order (as for the Berlin museums: found, else made): placeOfDiscovery, placeOfCreation,
           provenance, index.place. The index gives only the bare name ("abbaye"); provenance
           gives the same place with its hierarchy ("abbaye (France->Saint-Denis)"). French names → English present-day label + country via
           data/louvre_places.json (reviewed by hand) and the hierarchy the Louvre prints in
           brackets ("Antinoé (Moyenne Égypte->Égypte->Afrique du Nord)"). Coordinates only
           from GeoNames (single exact match in the country) or Ex Situ's country point;
           never typed in. Several alternatives ("A (?) ; B (?)") → the country when all
           share one, else no point. "(?)" → "X?" on the label. place_name stays the raw text.
  Dates    dateCreated startYear/endYear as the museum gives them (negative = BCE),
           period names in English (data/louvre_periods.json + patterns for centuries).
  Acquisition year from the first dated entry of acquisitionDetails (arrival, inventory
           entry, assignment: confirmed; commission, council, decree: inferred).
  Images   first photograph's large URL, never copied; the credit goes to image_rights.
  Titles   the museum's own (French); not translated.

Usage (from etl/):
    python sources/scrape_louvre.py map --dry-run      # counts + samples, writes only the csv reports
    python sources/scrape_louvre.py map                # writes louvre_objects.json
"""

import csv
import hashlib
import json
import os
import re
import time
from collections import Counter

import sys
ETL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # etl/
sys.path.insert(0, ETL)  # modules in etl/ itself and in its folders
from sources.scrape_wmw import Places, km, label_of, name_variants

HERE = ETL  # data, caches and reports stay in etl/
DATA = os.path.join(HERE, "data")
NOTE_TAG = "[louvre]"
INSTITUTION = {
    "institution_name": "Musée du Louvre",
    "institution_place": "Paris, France",
    "institution_latitude": 48.8606,
    "institution_longitude": 2.3376,
    "institution_city_en": "Paris",
    "institution_country_en": "France",
}
# Photographs: free only for listed museographic, scientific and educational uses, with
# credit and permalink (CGU, 19 March 2026). The credit line of the photo goes in here.
IMAGE_RIGHTS_FALLBACK = "© Musée du Louvre"

ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50}


def roman(s: str) -> int:
    n = 0
    for a, b in zip(s, s[1:] + " "):
        n += -ROMAN[a] if ROMAN.get(b, 0) > ROMAN[a] else ROMAN[a]
    return n


def ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


PART = r"(?:(?P<n>\d+)(?:e|er|ère|ème|ᵉ)\s+(?P<kind>quart|moitié|tiers)|(?P<word>début|fin|milieu))"
CENTURY = re.compile(rf"^(?:{PART}\s+(?:du\s+|de\s+)?)?(?P<r>[IVXL]+)(?:e|er|ème|ᵉ)\s*(?:s\.|siècle)"
                     rf"(?:\s*(?P<era>av\.?\s*J\.-C\.|ap\.?\s*J\.-C\.))?$", re.I)
MILL = re.compile(r"^(?P<r>[IVXL]+)(?:e|er|ème|ᵉ)\s*(?:mill\.?|millénaire)(?:\s*(?P<era>av\.?\s*J\.-C\.|ap\.?\s*J\.-C\.))?$", re.I)
PARTS = {"quart": "quarter", "moitié": "half", "tiers": "third"}
WORDS = {"début": "early", "fin": "late", "milieu": "mid"}
DYNASTY = re.compile(r"^(?P<w>début|fin)?\s*(?P<r>[IVXL]+)(?:e|ème|ᵉ)\s+dynastie$", re.I)


def era_of(era):
    return "BCE" if era and era.lower().startswith("av") else "CE"


class Periods:
    def __init__(self):
        self.table = {k: v for k, v in json.load(open(os.path.join(DATA, "louvre_periods.json"), encoding="utf-8")).items()
                      if not k.startswith("_")}
        self.unresolved = Counter()

    def one(self, seg: str) -> str:
        s = re.sub(r"\s+", " ", seg).strip()
        uncertain = bool(re.search(r"\(\s*\?\s*\)\s*$", s))
        core = re.sub(r"\s*\(\s*\?\s*\)\s*$", "", s).strip()
        out = self.core(core)
        return out + (" (?)" if uncertain else "")

    def core(self, s: str) -> str:
        if s.lower() in self.table:
            return self.table[s.lower()]
        first = s.split(" = ")[0].strip()          # "4e quart du XVIIIe siècle = dernier quart du …"
        if first.lower() in self.table:
            return self.table[first.lower()]
        m = CENTURY.match(first)
        if m:
            c = roman(m.group("r").upper())
            span = f"{ordinal(c)} century {era_of(m.group('era'))}" if m.group("era") else f"{ordinal(c)} century"
            if m.group("kind"):
                return f"{ordinal(int(m.group('n')))} {PARTS[m.group('kind').lower()]} of the {span}"
            if m.group("word"):
                return f"{WORDS[m.group('word').lower()]} {span}"
            return span
        m = MILL.match(first)
        if m:
            e = era_of(m.group("era")) if m.group("era") else "CE"
            return f"{ordinal(roman(m.group('r').upper()))} millennium {e}"
        m = DYNASTY.match(first)
        if m:
            w = (m.group("w") or "").lower()
            return (f"{WORDS[w]} " if w else "") + f"{ordinal(roman(m.group('r').upper()))} Dynasty"
        self.unresolved[s] += 1
        return s

    def text(self, raw: str) -> str:
        parts = [self.one(p) for p in re.split(r"\s*;\s*", raw) if p.strip()]
        return "; ".join(dict.fromkeys(parts))


def parse_dates(rec: dict, periods: Periods):
    ds = [d for d in rec.get("dateCreated") or [] if isinstance(d, dict)]
    if not ds:
        return None
    d = ds[0]
    start = d.get("startYear") if isinstance(d.get("startYear"), int) else None
    end = d.get("endYear") if isinstance(d.get("endYear"), int) else None
    imp = (d.get("imprecision") or "").strip()
    if start is not None and end is None:
        end = start if imp != "après" else None
    if imp == "avant":
        start, end = None, (end if end is not None else start)
    elif imp == "après":
        end = None
    texts = [t["text"] for t in ds if t.get("text")]
    display = periods.text(" ; ".join(dict.fromkeys(texts))) if texts else ""
    if imp == "vers" and display:
        display = "c. " + display
    if start is None and end is None:
        precision = "unknown"
    elif imp == "vers":
        precision = "circa"
    elif imp == "avant":
        precision = "before"
    elif imp == "après":
        precision = "after"
    else:
        precision = "exact" if start == end else "range"
    return {"display": display or None, "start": start, "end": end, "precision": precision,
            "source_text": " ; ".join(dict.fromkeys(texts)) or None}


ACQ_ORDER = ["date d'arrivée au Musée", "date de l'inscription sur l'inventaire", "date d'affectation",
             "date de comité/commission", "date du conseil", "date de l'arrêté", "date du décret", "date"]
ACQ_CONFIRMED = set(ACQ_ORDER[:3])


def acquisition(rec: dict):
    found = {}
    for a in rec.get("acquisitionDetails") or []:
        for d in a.get("dates") or []:
            y = d.get("startYear")
            if isinstance(y, int) and d.get("type") in ACQ_ORDER:
                found.setdefault(d["type"], y)
    for t in ACQ_ORDER:
        if t in found:
            return found[t], ("confirmed" if t in ACQ_CONFIRMED else "inferred"), t
    return None, None, None


# --------------------------------------------------------------------- places

PAREN = re.compile(r"\(((?:[^()]|\([^()]*\))*)\)")


def parse_candidate(s: str) -> dict:
    s = re.sub(r"\s+", " ", s).strip()
    uncertain = bool(re.search(r"\(\s*\?\s*\)", s))
    s = re.sub(r"\(\s*\?\s*\)", "", s).strip()
    parens = PAREN.findall(s)
    head = PAREN.sub("", s).strip()
    head = head.split("->")[0].strip()            # "Cour Napoléon->zone 3" -> the courtyard
    names = [n.strip() for n in re.split(r"\s*=\s*", head) if n.strip()]
    path = []
    for p in parens:
        if p.startswith("="):
            names += [n.strip() for n in re.split(r"\s*=\s*", p) if n.strip()]
        else:
            path += [x.strip() for x in p.split("->") if x.strip()]
    return {"names": names, "path": path, "uncertain": uncertain, "raw": s}


# A kind of building or an area word says nothing without the town in its hierarchy.
GENERIC = re.compile(r"(?:abbaye|cathédrale|château|chapelle|citadelle|collégiale|couvent|église|hôtel|jardin|mosquée|"
                     r"musée|nécropole|palais|parc|place|porte|prieuré|sanctuaire|temple|tombe|tombeau|village)s?$", re.IGNORECASE)


class Resolver:
    def __init__(self, gazetteer: str):
        self.table = {k: v for k, v in json.load(open(os.path.join(DATA, "louvre_places.json"), encoding="utf-8")).items()
                      if not k.startswith("_")}
        countries = os.path.join(DATA, "louvre_countries.json")
        self.places = Places(gazetteer, countries)
        # seed the country points with the ones the Weltmuseum run already measured
        self.places.points_path = os.path.join(HERE, "louvre_country_points.json")
        for path in (os.path.join(HERE, "wmw_country_points.json"), self.places.points_path):
            if os.path.exists(path):
                self.places.points.update(json.load(open(path, encoding="utf-8")))
        self.regions = json.load(open(countries, encoding="utf-8")).get("_regions", {}).get("map", {})
        wd_path = os.path.join(DATA, "louvre_wikidata_points.json")
        self.wikidata = {k: v for k, v in json.load(open(wd_path, encoding="utf-8")).items() if not k.startswith("_")}
        self.unresolved = Counter()
        self.gazetteer = gazetteer

    def wanted_names(self):
        out = {"luxor"}  # resolve_one, "Thèbes"
        for e in self.table.values():
            for lk in e.get("lookup") or []:
                out |= {v.lower() for v in name_variants(lk)}
        return out

    def country_in(self, c: dict):
        """A country named by the record's own name or by its hierarchy (deepest first)."""
        for n in c["names"]:
            if n in self.places.country_of:
                return self.places.country_of[n], True
        for seg in reversed(c["path"]):
            for part in re.split(r"\s*=\s*", seg):
                if part in self.places.country_of:
                    return self.places.country_of[part], False
        for seg in reversed(c["path"]):          # regions / departments name their country too
            for part in re.split(r"\s*=\s*", seg):
                if part.strip() in self.regions:
                    return self.regions[part.strip()], False
        for n in c["names"]:
            if n in self.regions and n not in self.table:
                return self.regions[n], False
        return None, False

    RANK = ["ANS", "RUIN", "HSTS", "PPLC", "PPLA", "PPLA2", "PPLA3", "PPLA4", "MND", "HLL", "ISL", "PPL"]

    def pick(self, names, country: str, prefer=None):
        """Best GeoNames point for a reviewed table entry: archaeological sites and capitals/seats
        first, several towns of one name only when they lie within 10 km of each other (or, for
        communes, near the same-named ADM2-4 unit); otherwise None (the country point is used)."""
        cc = self.places.iso.get(country)
        hits = {}
        adm = []
        for n in names:
            for v in name_variants(n):
                for gid, lat, lon, fclass, fcode, gname in self.places.gaz.get((cc, v.lower()), set()):
                    if fclass in ("P", "S", "T") and (fclass != "T" or fcode in ("MND", "HLL", "ISL", "ISLET")):
                        hits[gid] = (lat, lon, fcode, gname)
                    elif fclass == "A" and fcode in ("ADM2", "ADM3", "ADM4"):
                        adm.append((lat, lon))
        if not hits:
            return None
        if adm and not any(f in ("ANS", "RUIN", "PPLC") for _, _, f, _ in hits.values()):
            near = {g: h for g, h in hits.items() if any(km((h[0], h[1]), a) <= 6 for a in adm)}
            hits = near or hits
        order = ([prefer] if prefer else []) + self.RANK
        for code in order:
            top = {g: h for g, h in hits.items() if h[2] == code}
            if top:
                pts = [(h[0], h[1]) for h in top.values()]
                if all(km(pts[0], q) <= 10 for q in pts):
                    gid, (lat, lon, fcode, gname) = next(iter(top.items()))
                    return round(lat, 5), round(lon, 5), f"GeoNames {gid} {fcode} (reviewed place, country {cc})", gname
                return None
        return None

    def point(self, country_en: str):
        return self.places.country_point(country_en)

    def resolve_one(self, c: dict) -> dict:
        if c["names"] and all(GENERIC.match(n) for n in c["names"]):
            towns = [p for p in c["path"] if p not in self.places.country_of and p not in self.regions
                     and not GENERIC.match(p)]
            if towns:
                c = {**c, "names": [towns[-1]]}
        entry = next((self.table[n.lower()] for n in c["names"] if n.lower() in self.table), None)
        if not entry:   # "Suse apadana", "Jéricho tombe 5": a sub-area of a reviewed site (prefix: true)
            for n in c["names"]:
                words = n.split()
                for k in range(len(words) - 1, 0, -1):
                    e = self.table.get(" ".join(words[:k]).lower())
                    if e and e.get("prefix"):
                        entry = e
                        break
                if entry:
                    break
        raw = c["names"][0] if c["names"] else c["raw"]
        if raw == "Thèbes" and self.country_in({"names": [], "path": c["path"]})[0] == "Egypt":
            # Two places of one name; the reviewed entry is the Greek one. Other such pairs:
            # audit/audit_countries.py, "contradicts".
            entry = {"label": "Luxor", "hist": "Thebes", "country": "Egypt", "level": "city", "lookup": ["Luxor"]}
        if entry and entry.get("level") == "skip":
            return {"kind": "skip", "name": raw}
        if entry:
            country, level = entry["country"], entry["level"]
            label, hist = entry.get("label"), entry.get("hist")
            if level in ("city", "site"):
                wd = self.wikidata.get(entry.get("wikidata") or "")
                hit = ((wd["lat"], wd["lon"], f"Wikidata {entry['wikidata']} P625", label) if wd
                       else self.pick(entry.get("lookup") or [label], country, entry.get("prefer")))
                if hit:
                    lat, lon, source, gname = hit
                    return {"kind": "ok", "name": raw, "label": label, "hist": hist, "country": country,
                            "lat": lat, "lon": lon, "level": level, "source": f"coordinates: {source}"}
                self.unresolved[(raw, country)] += 1
                note = f"specific place not found in GeoNames: {label}; country point"
            else:
                note = "region: Ex Situ country point"
            pt = self.point(country)
            if not pt:
                return {"kind": "unlocated", "name": raw, "country": country, "why": "no country point"}
            return {"kind": "ok", "name": raw, "label": label, "hist": hist, "country": country,
                    "lat": pt[0], "lon": pt[1], "level": "country-point", "source": note}
        country, is_country = self.country_in(c)
        if country and is_country:
            pt = self.point(country)
            if not pt:
                return {"kind": "unlocated", "name": raw, "country": country, "why": "no country point"}
            return {"kind": "ok", "name": raw, "label": country, "hist": None, "country": country,
                    "lat": pt[0], "lon": pt[1], "level": "country", "source": "coordinates: Ex Situ country point"}
        if country:
            for n in c["names"]:
                hit = self.places.resolve(n, country)
                if hit:
                    lat, lon, source, gname = hit
                    return {"kind": "ok", "name": raw, "label": label_of(gname, n), "hist": None, "country": country,
                            "lat": lat, "lon": lon, "level": "place", "source": f"coordinates: {source}"}
            self.unresolved[(raw, country)] += 1
            pt = self.point(country)
            if pt:
                return {"kind": "ok", "name": raw, "label": raw, "hist": None, "country": country,
                        "lat": pt[0], "lon": pt[1], "level": "country-point",
                        "source": f"specific place not resolved: {raw}; country point (French name kept as label)"}
            return {"kind": "unlocated", "name": raw, "country": country, "why": "no country point"}
        self.unresolved[(raw, "")] += 1
        return {"kind": "unlocated", "name": raw, "country": None, "why": "no country in the record's hierarchy"}

    def origin(self, rec: dict) -> dict:
        fields = [("discovery", rec.get("placeOfDiscovery")), ("creation", rec.get("placeOfCreation"))]
        fields += [("index", rec.get("provenance"))]
        fields += [("index", "; ".join(x["value"] for x in (rec.get("index") or {}).get("place", [])))]
        for kind, raw in fields:
            raw = re.sub(r"\s+", " ", raw or "").strip()
            if not raw:
                continue
            cands = [parse_candidate(p) for p in re.split(r"\s*;\s*", raw) if p.strip()]
            res = [self.resolve_one(c) for c in cands]
            res = [r for r in res if r["kind"] != "skip"]
            if not res:
                continue                      # "Inconnu": try the next field
            unc = any(c["uncertain"] for c in cands)
            if len(res) == 1:
                o = res[0]
            else:
                countries = {r.get("country") for r in res}
                labels = {r.get("label") for r in res if r["kind"] == "ok"}
                if len(labels) == 1 and all(r["kind"] == "ok" for r in res):
                    o = res[0]
                elif len(countries) == 1 and None not in countries:
                    c = next(iter(countries))
                    pt = self.point(c)
                    o = ({"kind": "ok", "label": c, "hist": None, "country": c, "lat": pt[0], "lon": pt[1],
                          "level": "country", "source": "several places named, same country: Ex Situ country point"}
                         if pt else {"kind": "unlocated", "country": c, "why": "no country point"})
                else:
                    o = {"kind": "unlocated", "country": None, "why": "several places in different countries"}
            o = {**o, "field": kind, "raw": raw, "uncertain": unc}
            return o
        return {"kind": "none", "field": None, "raw": None}


def stable_object_id(ark: str) -> int:
    return int.from_bytes(hashlib.sha256(ark.encode()).digest()[:8], "big") >> 11


def inventory(rec: dict):
    nums = rec.get("objectNumber") or []
    main = next((n["value"] for n in nums if n.get("type") == "Numéro principal"), None)
    return main or (nums[0]["value"] if nums else None)


def image_of(rec: dict):
    for im in rec.get("image") or []:
        if isinstance(im, dict) and im.get("urlImage"):
            return im["urlImage"], (im.get("copyright") or "").strip() or IMAGE_RIGHTS_FALLBACK
    return None, None


def cmd_map(args) -> None:
    cache = os.path.join(HERE, "reports", "louvre_records.jsonl")
    last = {}
    for line in open(cache, encoding="utf-8"):
        try:
            r = json.loads(line)
            last[r["ark"]] = r
        except (json.JSONDecodeError, KeyError):
            continue
    resolver, periods = Resolver(args.gazetteer), Periods()
    resolver.places.add_country_files(args.gazetteer, resolver.wanted_names() | {
        v.lower() for r in last.values() if r.get("status") == 200
        for v in [(r["record"].get("placeOfCreation") or r["record"].get("placeOfDiscovery") or "").split("(")[0]
                  .split("=")[0].strip()] if v})
    stats, kept, flagged, today = Counter(), [], [], time.strftime("%Y-%m-%d")
    for ark, d in last.items():
        if d.get("status") != 200:
            stats[f"fetch HTTP {d.get('status')}"] += 1
            continue
        rec = d["record"]
        o = resolver.origin(rec)
        dt = parse_dates(rec, periods)
        img, rights = image_of(rec)
        acq_year, acq_conf, acq_type = acquisition(rec)
        url = rec.get("url") or f"https://collections.louvre.fr/ark:/53355/{ark.split('/')[-1]}"
        notes = []
        label = o.get("label")
        if o["kind"] == "ok":
            if o.get("uncertain") and o.get("level") not in ("country",):
                label = f"{label}?"
            notes.append(f"origin from the Louvre's {'place of creation' if o['field'] == 'creation' else 'place of discovery' if o['field'] == 'discovery' else 'place index'} \"{o['raw']}\"")
            notes.append(o["source"])
            stats[f"placed: {o['level']}"] += 1
        elif o["kind"] == "unlocated":
            notes.append(f"origin \"{o['raw']}\"; no point: {o['why']}, indexed without a point")
            stats[f"unlocated: {o['why']}"] += 1
        else:
            stats["no place in the record"] += 1
        out = {
            "object_id": stable_object_id(ark),
            "title": rec.get("title") or None,
            "img_url": img,
            "image_rights": rights if img else None,
            "source_link": url,
            **INSTITUTION,
            "inventory_number": inventory(rec),
            "place_name": o.get("raw"),
            "place_name_normalized": label if o["kind"] == "ok" else None,
            "historical_name": o.get("hist") if o["kind"] == "ok" else None,
            "latitude": o.get("lat") if o["kind"] == "ok" else None,
            "longitude": o.get("lon") if o["kind"] == "ok" else None,
            "country_en": o.get("country"),
            "origin_event_type_en": ("Found" if o["field"] == "discovery" else "Created"
                                     if o["field"] == "creation" else "Attributed place") if o["kind"] != "none" else None,
            "origin_is_findspot": (o["field"] == "discovery") if o["kind"] != "none" else None,
            "object_date": dt["source_text"] if dt else None,
            "object_date_display": dt["display"] if dt else None,
            "object_date_earliest": dt["start"] if dt else None,
            "object_date_latest": dt["end"] if dt else None,
            "object_date_precision": dt["precision"] if dt else None,
            "acquisition_year": acq_year,
            "acquisition_date_confidence": acq_conf,
            "acquisition_date_precision": "exact" if acq_year else None,
            "time": ([{"time_name": dt["display"] or dt["source_text"], "time_start": dt["start"], "time_end": dt["end"]}]
                     if dt and (dt["start"] is not None or dt["end"] is not None) else []),
            "object_links": [{"link_text": url, "link_display": "Institution object page"}],
            "geocoder_source": "louvre",
            "geocoding_status": "ok" if o["kind"] == "ok" else ("ambiguous" if o["kind"] == "unlocated" else None),
            "geocoding_notes": f"{NOTE_TAG} {today} " + "; ".join(notes) + ("; " if notes else "") + "desk review, not verified",
            "review_status": None,
            "_department": rec.get("collection"),
        }
        kept.append(out)
        if o["kind"] != "ok":
            flagged.append(out)
    print(f"{len(last)} cached records")
    for k, v in sorted(stats.items(), key=lambda kv: -kv[1]):
        print(f"  {v:>7}  {k}")
    for name, rows in (("louvre_unresolved_places.csv", [(a, b, n) for (a, b), n in resolver.unresolved.most_common()]),
                       ("louvre_unresolved_periods.csv", [(k, "", n) for k, n in periods.unresolved.most_common()])):
        with open(os.path.join(HERE, "reports", name), "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["label", "country_en", "objects"])
            w.writerows(rows)
    print(f"unresolved places {len(resolver.unresolved)}, unresolved periods {len(periods.unresolved)} -> reports/louvre_unresolved_*.csv")
    if args.dry_run:
        import random
        random.seed(5)
        for rec in random.sample(kept, min(args.show, len(kept))):
            print(json.dumps({k: rec[k] for k in ("source_link", "inventory_number", "title", "place_name",
                                                  "place_name_normalized", "historical_name", "country_en", "latitude",
                                                  "longitude", "object_date_display", "object_date_earliest",
                                                  "object_date_latest", "acquisition_year", "geocoding_notes")},
                             ensure_ascii=False))
        return
    out_path = os.path.join(HERE, "louvre_objects.json")
    json.dump(kept, open(out_path, "w", encoding="utf-8"), ensure_ascii=False)
    json.dump(flagged, open(os.path.join(HERE, "louvre_flagged.json"), "w", encoding="utf-8"), ensure_ascii=False)
    print(f"wrote {len(kept)} records to {out_path}, {len(flagged)} flagged")

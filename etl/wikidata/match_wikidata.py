#!/usr/bin/env python3
"""
Pilot: match Ex Situ places and holding institutions to Wikidata Q-IDs (and GeoNames IDs).

READ-ONLY. Nothing is written to the database (the connection is opened read-only) and no
Ex Situ table, column or output is changed. Results are three report files under etl/reports/.
There is no --apply: applying a mapping anywhere is a separate, later decision.

Keys (same grouping as the Linked Art place records, backend place-group.js):
  country place : country_en                     -> /api/linked-data/place-records?country=X
  site place    : country_en + PLACE_GROUP_KEY   -> /api/linked-data/place-records?country=X&site=Y
  institution   : institution_name
The SQL for PLACE_GROUP_KEY / PLACE_DISPLAY_EXPR is read from place-group.js (via node) so the
grouping cannot drift from the backend.

Matching, in order of trust (a mapping row is only ever "accepted" when every gate passes; a
failed gate is "review", never a guess; nothing is matched by fuzzy name):
  Countries    ISO 3166 code from the GeoNames countryInfo file by exact name -> Wikidata item
               with that ISO code (P297). A name that is no ISO country (a region the source files
               as a country, e.g. "Central Asia") is NOT matched: confidence "review".
  Sites        candidates from the local GeoNames dump (allCountries) in the same country and within
               SITE_RADIUS_KM of the Ex Situ point whose name / ascii name / alternate name equals
               (case- and accent-insensitive, exact) the present-day label, a stored historical name
               or a stored spelling variant. GeoNames id -> Wikidata item (P1566) through the
               Wikidata SPARQL endpoint. Accepted only if country (P17 -> P297) agrees with the
               Ex Situ country AND the Wikidata coordinate (P625) is within SITE_RADIUS_KM of the
               Ex Situ point AND exactly one best candidate remains. Several candidates, a missing
               coordinate or a distance above the threshold: review.
  Institutions Wikidata search (wbsearchentities) for institution_name, then verified on the item:
               instance of (subclass of) museum / art gallery / library / archives, country agrees with
               institution_country_en, and the website (P856) domain equals the domain of the
               institution's source links (strong), or name equals label/alias and the item's
               coordinate is within INST_RADIUS_KM of the stored institution point.

HTTP: sequential, at most 1 request/second per host, every response cached on disk
(etl/reports/wikidata_cache/), generic User-Agent without personal data.

Usage:
  python3 etl/wikidata/match_wikidata.py                    # pilot set; network on (cached); writes reports
  python3 etl/wikidata/match_wikidata.py --no-network       # cache only; lists what would be fetched
  python3 etl/wikidata/match_wikidata.py --site-limit 0     # full set of site groups (see summary for cost)
Environment (same as the other ETL scripts): DATABASE_HOST/PORT/NAME/USERNAME/PASSWORD
(defaults: 127.0.0.1:5432, database museum_db, current OS user).
"""
import argparse
import csv
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ETL = ROOT / "etl"
GAZ = ETL / "data" / "gazetteer"
REPORTS = ETL / "reports"
CACHE = REPORTS / "wikidata_cache"
PLACE_GROUP_JS = ROOT / "backend" / "src" / "api" / "museum-object" / "services" / "place-group.js"

USER_AGENT = "museum-index/1.0"
SITE_RADIUS_KM = 25.0      # site: Wikidata/GeoNames point vs Ex Situ point
INST_RADIUS_KM = 5.0       # institution: Wikidata coordinate vs stored institution point
MIN_INTERVAL_S = 1.0       # per host
SPARQL_BATCH = 150
INSTITUTION_TYPES = {      # museum, art gallery, library, archives (subclass closure on Wikidata)
    "Q33506": "museum", "Q1007870": "art gallery", "Q7075": "library", "Q166118": "archives"}

COLUMNS = ["key", "country", "site_or_name", "ex_situ_lat", "ex_situ_lon", "object_count", "qid",
           "wikidata_label", "wikidata_lat", "wikidata_lon", "geonames_id", "distance_km", "method",
           "confidence", "reason", "historical_names", "wikidata_types", "other_candidates"]


# ----------------------------------------------------------------------------- helpers
def haversine(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 6371.0088 * 2 * math.asin(math.sqrt(a))


def fold(s):
    """Case- and accent-insensitive exact-comparison key (no fuzzy matching)."""
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = s.replace("ı", "i").replace("ł", "l").replace("ø", "o").replace("đ", "d").replace("ß", "ss")
    s = re.sub(r"\s*\((city|province|provinz|stad|state|district|region|prov\.)\)\s*$", "", s)
    s = re.sub(r"\s*\?+\s*$", "", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return s.strip()


def registrable(host):
    host = (host or "").lower().split(":")[0]
    parts = [p for p in host.split(".") if p]
    if len(parts) >= 3 and parts[-2] in ("co", "ac", "org", "gov", "com", "edu") and len(parts[-1]) == 2:
        return ".".join(parts[-3:])
    return ".".join(parts[-2:])


class Http:
    """Sequential, rate-limited (1 request/second per host), disk-cached GET/POST."""

    def __init__(self, network):
        self.network = network
        self.last = defaultdict(float)
        self.fetched = 0
        self.cached = 0
        self.missing = 0
        self.errors = []
        self.retries = 0
        CACHE.mkdir(parents=True, exist_ok=True)

    def get(self, url, data=None, accept="application/json"):
        key = hashlib.sha256((url + "\n" + (data or "")).encode()).hexdigest()
        path = CACHE / (key + ".json")
        if path.exists():
            self.cached += 1
            return json.loads(path.read_text())
        if not self.network:
            self.missing += 1
            return None
        host = urllib.parse.urlparse(url).netloc
        for attempt in range(4):
            wait = MIN_INTERVAL_S - (time.time() - self.last[host])
            if wait > 0:
                time.sleep(wait)
            req = urllib.request.Request(url, data=data.encode() if data else None,
                                         headers={"User-Agent": USER_AGENT, "Accept": accept})
            if data:
                req.add_header("Content-Type", "application/x-www-form-urlencoded")
            self.last[host] = time.time()
            try:
                with urllib.request.urlopen(req, timeout=90) as r:
                    body = json.loads(r.read().decode("utf-8"))
                if isinstance(body, dict) and "error" in body:   # the API answers 200 with an error ("search is too busy")
                    if attempt < 3:
                        self.retries += 1
                        time.sleep(20 * (attempt + 1))
                        continue
                    self.errors.append(f"API error {body['error'].get('code')}: {url[:160]}")
                    return None                                  # never cached
                path.write_text(json.dumps(body, ensure_ascii=False))
                self.fetched += 1
                return body
            except urllib.error.HTTPError as e:
                if e.code in (429, 500, 502, 503, 504) and attempt < 3:
                    self.retries += 1
                    time.sleep(float(e.headers.get("Retry-After") or 5 * (attempt + 1)))
                    continue
                self.errors.append(f"HTTP {e.code}: {url[:160]}")
                return None
            except Exception as e:  # network / JSON error
                if attempt < 3:
                    self.retries += 1
                    time.sleep(5 * (attempt + 1))
                    continue
                self.errors.append(f"{type(e).__name__}: {e}: {url[:160]}")
                return None

    def sparql(self, query):
        body = self.get("https://query.wikidata.org/sparql", data=urllib.parse.urlencode(
            {"query": query, "format": "json"}), accept="application/sparql-results+json")
        return None if body is None else body["results"]["bindings"]

    def api(self, **params):
        params["format"] = "json"
        return self.get("https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode(params))


def parse_point(wkt):
    m = re.match(r"Point\(([-\d.eE+]+) ([-\d.eE+]+)\)", wkt or "")
    return (float(m.group(2)), float(m.group(1))) if m else (None, None)


def qid_of(uri):
    return uri.rsplit("/", 1)[-1]


# ----------------------------------------------------------------------------- Ex Situ data (read-only)
def place_group_sql():
    js = (f"const p=require({json.dumps(str(PLACE_GROUP_JS))});"
          "console.log(JSON.stringify({k:p.PLACE_GROUP_KEY,d:p.PLACE_DISPLAY_EXPR}))")
    out = json.loads(subprocess.check_output(["node", "-e", js]))
    return out["k"], out["d"]


def db_connect():
    import psycopg2
    conn = psycopg2.connect(
        host=os.environ.get("DATABASE_HOST", "127.0.0.1"), port=int(os.environ.get("DATABASE_PORT", 5432)),
        dbname=os.environ.get("DATABASE_NAME", "museum_db"),
        user=os.environ.get("DATABASE_USERNAME") or None, password=os.environ.get("DATABASE_PASSWORD") or None)
    conn.set_session(readonly=True, autocommit=False)   # any write would raise
    return conn


def load_exsitu(conn):
    """Countries, site groups and institutions as the Linked Art place records group them."""
    gkey, gdisp = place_group_sql()
    cur = conn.cursor()
    base = "FROM museum_objects WHERE published_at IS NOT NULL AND review_status IS DISTINCT FROM 'rejected'"
    LAT, LON = "COALESCE(manual_latitude, latitude)", "COALESCE(manual_longitude, longitude)"
    country = "COALESCE(NULLIF(country_en::text, ''), 'Unknown')"
    DEDUP = "CASE WHEN inventory_number IS NOT NULL AND inventory_number != '' THEN inventory_number ELSE id::text END"

    # one row per group: counts, display label, historical names, spellings, institutions
    cur.execute(f"""
      SELECT {country} AS country, {gkey} AS gkey, mode() WITHIN GROUP (ORDER BY {gdisp}) AS label,
             COUNT(DISTINCT {DEDUP}) AS n, COUNT(DISTINCT institution_name) AS inst,
             array_agg(DISTINCT BTRIM(historical_name)) FILTER (WHERE NULLIF(BTRIM(historical_name), '') IS NOT NULL),
             array_agg(DISTINCT BTRIM(city_en)) FILTER (WHERE NULLIF(BTRIM(city_en), '') IS NOT NULL),
             array_agg(DISTINCT institution_name) FILTER (WHERE institution_name IS NOT NULL),
             array_agg(DISTINCT BTRIM(place_name_normalized)) FILTER (WHERE NULLIF(BTRIM(place_name_normalized), '') IS NOT NULL)
      {base} GROUP BY 1, 2""")
    groups = cur.fetchall()
    # most common point per group (the Linked Art record's point)
    cur.execute(f"""
      SELECT DISTINCT ON (country, gkey) country, gkey, lat, lon, n FROM (
        SELECT {country} AS country, {gkey} AS gkey, {LAT} AS lat, {LON} AS lon, COUNT(DISTINCT {DEDUP}) AS n
        {base} AND {LAT} IS NOT NULL AND {LON} IS NOT NULL GROUP BY 1, 2, 3, 4) t
      ORDER BY country, gkey, n DESC, lat, lon""")
    points = {(r[0], r[1]): (float(r[2]), float(r[3]), r[4]) for r in cur.fetchall()}
    cur.execute(f"""
      SELECT institution_name, COUNT(DISTINCT {DEDUP}), avg(institution_latitude), avg(institution_longitude),
             mode() WITHIN GROUP (ORDER BY institution_city_en), mode() WITHIN GROUP (ORDER BY institution_country_en),
             array_agg(DISTINCT substring(source_link from '://([^/]+)')) FILTER (WHERE source_link IS NOT NULL)
      {base} AND institution_name IS NOT NULL GROUP BY 1""")
    insts = cur.fetchall()
    cur.execute(f"""
      SELECT institution_name, substring(source_link from '://([^/]+)') AS host, COUNT(*) {base}
      AND institution_name IS NOT NULL AND source_link IS NOT NULL GROUP BY 1, 2""")
    hosts = defaultdict(Counter)
    for name, host, n in cur.fetchall():
        hosts[name][registrable(host)] += n
    cur.close()
    conn.rollback()

    countries, sites = {}, []
    for c, gk, label, n, ninst, hist, variants, pts, names in groups:
        if c == "Unknown":
            continue
        ckey = fold(c)
        pt = points.get((c, gk))
        rec = dict(country=c, gkey=gk, label=label, n=n, insts=pts or [], hist=hist or [], variants=variants or [], pt=pt,
                   names=names or [])
        if fold(label) == ckey or gk == ckey:
            # country-level group: label equals the country
            countries[c] = countries.get(c, {"country": c, "n": 0, "pt": None, "ptn": -1})
            countries[c]["n"] += n
            if pt and pt[2] > countries[c]["ptn"]:
                countries[c]["pt"], countries[c]["ptn"] = pt, pt[2]
        else:
            sites.append(rec)
    # countries that appear only through their sites
    totals = Counter()
    for c, gk, label, n, *_ in groups:
        if c != "Unknown":
            totals[c] += n
    for c in totals:
        countries.setdefault(c, {"country": c, "n": 0, "pt": None, "ptn": -1})
        countries[c]["total"] = totals[c]
    return countries, sites, insts, hosts


# ----------------------------------------------------------------------------- GeoNames dump
def load_country_info():
    iso = {}
    for line in (GAZ / "countryInfo.clean.txt").read_text(encoding="utf-8").splitlines():
        f = line.split("\t")
        if len(f) > 5 and f[0] and not line.startswith("#"):
            iso[fold(f[4])] = f[0]
    # spellings Ex Situ uses (CLAUDE.md: Palestine, United States) that GeoNames writes differently
    alias = {"united states": "US", "palestine": "PS", "czechia": "CZ", "czech republic": "CZ",
             "cote d ivoire": "CI", "ivory coast": "CI", "turkiye": "TR", "turkey": "TR", "russia": "RU",
             "south korea": "KR", "north korea": "KP", "iran": "IR", "syria": "SY", "laos": "LA",
             "vietnam": "VN", "tanzania": "TZ", "bolivia": "BO", "venezuela": "VE", "moldova": "MD",
             "brunei": "BN", "myanmar": "MM", "burma": "MM", "kosovo": "XK", "the netherlands": "NL",
             "united kingdom": "GB", "democratic republic of the congo": "CD", "republic of the congo": "CG",
             "east timor": "TL", "timor leste": "TL", "cabo verde": "CV", "cape verde": "CV",
             "eswatini": "SZ", "swaziland": "SZ", "north macedonia": "MK", "macedonia": "MK",
             "falkland islands malvinas": "FK", "falkland islands": "FK", "the gambia": "GM", "gambia": "GM",
             "bahamas": "BS", "the bahamas": "BS", "myanmar burma": "MM", "taiwan": "TW", "hong kong": "HK",
             "macau": "MO", "macao": "MO", "vatican city": "VA", "holy see": "VA", "curacao": "CW",
             "saint lucia": "LC", "saint kitts and nevis": "KN", "sao tome and principe": "ST",
             "trinidad and tobago": "TT", "bosnia and herzegovina": "BA", "serbia": "RS"}
    for k, v in alias.items():
        iso.setdefault(k, v)
    return iso


def scan_gazetteer(targets):
    """One streaming pass over allCountries.zip: GeoNames records of the target countries
    within SITE_RADIUS_KM (+ margin) of any target point. targets = [(iso, lat, lon)]."""
    cells = defaultdict(list)
    for i, (iso, lat, lon) in enumerate(targets):
        cells[(int(math.floor(lat)), int(math.floor(lon)))].append(i)
    found = defaultdict(list)
    zpath = GAZ / "allcountries" / "allCountries.zip"
    with zipfile.ZipFile(zpath) as z:
        with z.open("allCountries.txt") as fh:
            for raw in fh:
                f = raw.decode("utf-8", "replace").rstrip("\n").split("\t")
                if len(f) < 15:
                    continue
                try:
                    lat, lon = float(f[4]), float(f[5])
                except ValueError:
                    continue
                cell = (int(math.floor(lat)), int(math.floor(lon)))
                near = []
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        near += cells.get((cell[0] + dy, cell[1] + dx), [])
                if not near:
                    continue
                cc = f[8]
                for i in near:
                    iso, tlat, tlon = targets[i]
                    if cc == iso and haversine(lat, lon, tlat, tlon) <= SITE_RADIUS_KM:
                        names = {fold(f[1]), fold(f[2])} | {fold(a) for a in f[3].split(",") if a}
                        names.discard("")
                        found[i].append(dict(gid=f[0], name=f[1], names=names, lat=lat, lon=lon, fcl=f[6],
                                             fcode=f[7], pop=int(f[14] or 0)))
    return found


FCL_RANK = {"P": 0, "A": 1, "S": 2, "L": 3, "T": 4, "H": 5, "R": 6, "V": 7, "U": 8}
EXCLUDED_FCODES = {"HTL", "STNB", "RSTN", "RSTP", "BUSTN", "BUSTP", "MTRO", "PSTB", "RDJCT"}  # hotels, stations, junctions


# ----------------------------------------------------------------------------- Wikidata
def sparql_geonames(http, gids):
    """GeoNames id -> list of Wikidata items (P1566) with label, P625 and country ISO (P17 -> P297)."""
    out = defaultdict(list)
    gids = sorted(set(gids))
    for i in range(0, len(gids), SPARQL_BATCH):
        vals = " ".join(f'"{g}"' for g in gids[i:i + SPARQL_BATCH])
        q = f"""SELECT ?g ?item ?itemLabel ?coord ?iso (GROUP_CONCAT(DISTINCT ?tl; separator="|") AS ?types) WHERE {{
  VALUES ?g {{ {vals} }}
  ?item wdt:P1566 ?g .
  OPTIONAL {{ ?item wdt:P625 ?coord }}
  OPTIONAL {{ ?item wdt:P17 ?c . ?c wdt:P297 ?iso }}
  OPTIONAL {{ ?item wdt:P31 ?t . ?t rdfs:label ?tl FILTER(LANG(?tl) = "en") }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en" }}
}} GROUP BY ?g ?item ?itemLabel ?coord ?iso"""
        rows = http.sparql(q)
        if rows is None:
            continue
        for r in rows:
            lat, lon = parse_point(r.get("coord", {}).get("value"))
            out[r["g"]["value"]].append(dict(
                qid=qid_of(r["item"]["value"]), label=r.get("itemLabel", {}).get("value", ""), lat=lat, lon=lon,
                iso=r.get("iso", {}).get("value", ""), types=r.get("types", {}).get("value", "")))
    return out


def sparql_countries(http, isos):
    vals = " ".join(f'"{c}"' for c in sorted(isos))
    q = f"""SELECT ?iso ?item ?itemLabel ?coord WHERE {{
  VALUES ?iso {{ {vals} }}
  ?item wdt:P297 ?iso . FILTER NOT EXISTS {{ ?item wdt:P576 ?end }}
  OPTIONAL {{ ?item wdt:P625 ?coord }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en" }}
}}"""
    out = defaultdict(list)
    for r in http.sparql(q) or []:
        lat, lon = parse_point(r.get("coord", {}).get("value"))
        out[r["iso"]["value"]].append(dict(qid=qid_of(r["item"]["value"]), label=r.get("itemLabel", {}).get("value", ""),
                                           lat=lat, lon=lon))
    return out


def sparql_institution_items(http, qids):
    out = {}
    qids = sorted(set(qids))
    types = " ".join(f"wd:{t}" for t in INSTITUTION_TYPES)
    for i in range(0, len(qids), 60):
        vals = " ".join(f"wd:{q}" for q in qids[i:i + 60])
        q = f"""SELECT ?item ?itemLabel ?coord ?iso ?site ?isinst (GROUP_CONCAT(DISTINCT ?tl; separator="|") AS ?types) WHERE {{
  VALUES ?item {{ {vals} }}
  BIND(EXISTS {{ ?item wdt:P31/wdt:P279* ?ty . VALUES ?ty {{ {types} }} }} AS ?isinst)
  OPTIONAL {{ ?item wdt:P625 ?coord }}
  OPTIONAL {{ ?item wdt:P17 ?c . ?c wdt:P297 ?iso }}
  OPTIONAL {{ ?item wdt:P856 ?site }}
  OPTIONAL {{ ?item wdt:P31 ?t . ?t rdfs:label ?tl FILTER(LANG(?tl) = "en") }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en" }}
}} GROUP BY ?item ?itemLabel ?coord ?iso ?site ?isinst"""
        rows = http.sparql(q)
        if rows is None:
            continue
        for r in rows:
            d = out.setdefault(qid_of(r["item"]["value"]), dict(
                label=r.get("itemLabel", {}).get("value", ""), lat=None, lon=None, isos=set(), sites=set(),
                isinst=False, types=""))
            lat, lon = parse_point(r.get("coord", {}).get("value"))
            if lat is not None:
                d["lat"], d["lon"] = lat, lon
            if "iso" in r:
                d["isos"].add(r["iso"]["value"])
            if "site" in r:
                d["sites"].add(registrable(urllib.parse.urlparse(r["site"]["value"]).netloc))
            d["isinst"] = d["isinst"] or r.get("isinst", {}).get("value") == "true"
            d["types"] = r.get("types", {}).get("value", d["types"])
    return out


# ----------------------------------------------------------------------------- matching
def row(key, country, name, lat, lon, n, **kw):
    r = dict.fromkeys(COLUMNS, "")
    r.update(key=key, country=country, site_or_name=name, ex_situ_lat=lat if lat is not None else "",
             ex_situ_lon=lon if lon is not None else "", object_count=n)
    r.update(kw)
    return r


def match_countries(http, countries, isomap):
    rows = []
    wanted = {isomap[fold(c)] for c in countries if fold(c) in isomap}
    items = sparql_countries(http, wanted) if wanted else {}
    for c in sorted(countries, key=lambda c: -countries[c].get("total", countries[c]["n"])):
        d = countries[c]
        n = d.get("total", d["n"])
        pt = d["pt"]
        lat, lon = (pt[0], pt[1]) if pt else (None, None)
        key = f"country={c}"
        iso = isomap.get(fold(c))
        if not iso:
            rows.append(row(key, c, "", lat, lon, n, method="iso-name", confidence="review",
                            reason="name is no ISO country; region, territory or non-standard spelling filed as a country: not forced to a match"))
            continue
        cands = items.get(iso)
        if cands is None and not http.network:
            rows.append(row(key, c, "", lat, lon, n, method="iso-name", confidence="none", reason="Wikidata not queried (no network, cache empty)"))
        elif not cands:
            rows.append(row(key, c, "", lat, lon, n, method="iso-p297", confidence="none", reason=f"ISO {iso}: no current Wikidata item with this P297"))
        elif len(cands) > 1:
            rows.append(row(key, c, "", lat, lon, n, qid=cands[0]["qid"], wikidata_label=cands[0]["label"],
                            method="iso-p297", confidence="review", reason=f"ISO {iso}: several current Wikidata items ({', '.join(x['qid'] for x in cands)})",
                            other_candidates="; ".join(x["qid"] for x in cands[1:])))
        else:
            w = cands[0]
            dist = haversine(lat, lon, w["lat"], w["lon"]) if lat is not None and w["lat"] is not None else ""
            rows.append(row(key, c, "", lat, lon, n, qid=w["qid"], wikidata_label=w["label"], wikidata_lat=w["lat"] if w["lat"] is not None else "",
                            wikidata_lon=w["lon"] if w["lon"] is not None else "", geonames_id="", distance_km=round(dist, 1) if dist != "" else "",
                            method="iso-name+p297", confidence="accepted",
                            reason=f"name -> ISO {iso} (GeoNames countryInfo) -> Wikidata P297; distance is Ex Situ country centre point vs Wikidata coordinate, informational only"))
    return rows


def match_sites(http, sites, isomap):
    cases = []   # (site record, iso, targets index)
    targets = []
    rows = []
    for s in sites:
        iso = isomap.get(fold(s["country"]))
        if not iso or not s["pt"]:
            reason = "country is not an ISO country (see country report)" if not iso else "no point stored for this place"
            rows.append(row(f"country={s['country']}&site={s['label']}", s["country"], s["label"], s["pt"][0] if s["pt"] else None,
                            s["pt"][1] if s["pt"] else None, s["n"], method="geonames-exact-name", confidence="review" if not iso else "none",
                            reason=reason, historical_names="; ".join(s["hist"])))
            continue
        cases.append((s, iso, len(targets)))
        targets.append((iso, s["pt"][0], s["pt"][1]))
    print(f"scanning GeoNames dump for {len(targets)} site points …", file=sys.stderr)
    found = scan_gazetteer(targets)

    shortlists = {}
    for s, iso, ti in cases:
        wanted = {fold(s["label"])} | {fold(h) for h in s["hist"]} | {fold(v) for v in s["variants"]} | {fold(x) for x in s["names"]}
        wanted.discard("")
        hit = [c for c in found.get(ti, []) if c["names"] & wanted and c["fcode"] not in EXCLUDED_FCODES]
        for c in hit:
            c["dist"] = haversine(s["pt"][0], s["pt"][1], c["lat"], c["lon"])
            c["via"] = "label" if c["names"] & {fold(s["label"])} else "historical/variant name"
        hit.sort(key=lambda c: (FCL_RANK.get(c["fcl"], 9), -c["pop"], c["dist"]))
        shortlists[ti] = hit[:6]
    wd = sparql_geonames(http, [c["gid"] for h in shortlists.values() for c in h]) if any(shortlists.values()) else {}

    for s, iso, ti in cases:
        lat, lon = s["pt"][0], s["pt"][1]
        key = f"country={s['country']}&site={s['label']}"
        kw = dict(historical_names="; ".join(s["hist"]), method="geonames-exact-name+p1566")
        hit = shortlists[ti]
        if not hit:
            rows.append(row(key, s["country"], s["label"], lat, lon, s["n"], confidence="none",
                            reason=f"no GeoNames record in {iso} within {SITE_RADIUS_KM:g} km with this name, historical name or spelling", **kw))
            continue
        passed, failed = [], []
        wanted = {fold(s["label"])} | {fold(h) for h in s["hist"]} | {fold(v) for v in s["variants"]} | {fold(x) for x in s["names"]}
        label_issue = {}
        for c in hit:
            for w in wd.get(c["gid"], []):
                if fold(w["label"]) not in wanted:
                    label_issue[w["qid"]] = ("Wikidata item has no English label" if re.fullmatch(r"Q\d+", w["label"] or "") or not w["label"]
                                             else f"Wikidata label \"{w['label']}\" is none of the Ex Situ names")
                wdist = haversine(lat, lon, w["lat"], w["lon"]) if w["lat"] is not None else None
                ok_country = w["iso"] == iso
                ok_dist = wdist is not None and wdist <= SITE_RADIUS_KM
                (passed if ok_country and ok_dist else failed).append((c, w, wdist, ok_country, ok_dist))
        if not wd and not http.network:
            rows.append(row(key, s["country"], s["label"], lat, lon, s["n"], geonames_id=hit[0]["gid"], confidence="none",
                            reason="GeoNames candidate found; Wikidata not queried (no network, cache empty)", **kw))
            continue
        if not passed:
            if failed:
                c, w, wdist, okc, okd = failed[0]
                why = []
                if not okc:
                    why.append(f"Wikidata country {w['iso'] or '(none)'} differs from {iso}")
                if not okd:
                    why.append("Wikidata coordinate missing" if wdist is None else f"Wikidata coordinate {wdist:.1f} km from the Ex Situ point")
                rows.append(row(key, s["country"], s["label"], lat, lon, s["n"], qid=w["qid"], wikidata_label=w["label"],
                                wikidata_lat=w["lat"] if w["lat"] is not None else "", wikidata_lon=w["lon"] if w["lon"] is not None else "",
                                geonames_id=c["gid"], distance_km=round(wdist, 1) if wdist is not None else "", confidence="review",
                                reason="; ".join(why), wikidata_types=w["types"], **kw))
            else:
                rows.append(row(key, s["country"], s["label"], lat, lon, s["n"], geonames_id=hit[0]["gid"], confidence="none",
                                reason=f"GeoNames candidate(s) {', '.join(c['gid'] for c in hit[:3])} have no Wikidata item with this GeoNames id (P1566)", **kw))
            continue
        qids = {w["qid"] for _, w, *_ in passed}
        best = passed[0]    # shortlist is already ranked: populated place > admin > spot > area, population, distance
        c, w, wdist, *_ = best
        top_rank = (FCL_RANK.get(c["fcl"], 9),)
        tied = {w2["qid"] for c2, w2, *_ in passed if (FCL_RANK.get(c2["fcl"], 9),) == top_rank}
        if len(tied) > 1:
            conf, why = "review", f"several equally ranked Wikidata candidates within {SITE_RADIUS_KM:g} km ({', '.join(sorted(tied))})"
        elif len(hit) > 1 and sum(1 for h in hit if FCL_RANK.get(h["fcl"], 9) == top_rank[0]) > 1:
            conf, why = "review", f"{sum(1 for h in hit if FCL_RANK.get(h['fcl'], 9) == top_rank[0])} GeoNames records of the same feature class carry this name within {SITE_RADIUS_KM:g} km"
        else:
            conf, why = ("review", f"{label_issue[w['qid']]} (GeoNames {c['gid']}, {wdist:.1f} km)") if w["qid"] in label_issue else ("accepted", f"GeoNames {c['gid']} ({c['fcode']}) name match via {c['via']}, {c['dist']:.1f} km from the Ex Situ point; "
                                      f"Wikidata country {w['iso']} = {iso}; Wikidata label equals an Ex Situ name; Wikidata coordinate {wdist:.1f} km from the Ex Situ point")
        others = "; ".join(sorted(q for q in qids if q != w["qid"]))
        rows.append(row(key, s["country"], s["label"], lat, lon, s["n"], qid=w["qid"], wikidata_label=w["label"], wikidata_lat=w["lat"],
                        wikidata_lon=w["lon"], geonames_id=c["gid"], distance_km=round(wdist, 1), confidence=conf, reason=why,
                        wikidata_types=w["types"], other_candidates=others, **kw))
    return rows


def match_institutions(http, insts, hosts, isomap):
    rows, cand = [], {}
    for name, n, lat, lon, city, country, _ in insts:
        res = http.api(action="wbsearchentities", search=name, language="en", uselang="en", type="item", limit=8)
        cand[name] = res["search"] if res else None
    items = sparql_institution_items(http, [h["id"] for v in cand.values() if v for h in v]) if any(cand.values()) else {}
    for name, n, lat, lon, city, country, _ in sorted(insts, key=lambda r: -r[1]):
        lat = float(lat) if lat is not None else None
        lon = float(lon) if lon is not None else None
        iso = isomap.get(fold(country or ""))
        src_domains = [d for d, _ in hosts[name].most_common(3)]
        base = dict(method="wbsearch+type+country+website")
        key = f"institution={name}"
        if cand[name] is None:
            rows.append(row(key, country or "", name, lat, lon, n, confidence="none", reason="Wikidata search not run (no network, cache empty) or failed", **base))
            continue
        evaluated = []
        for h in cand[name]:
            it = items.get(h["id"])
            if not it or not it["isinst"]:
                continue
            dist = haversine(lat, lon, it["lat"], it["lon"]) if None not in (lat, it["lat"]) else None
            nm = fold(name)
            labels = {fold(h.get("label", ""))}
            texts = labels | {fold(h.get("match", {}).get("text", ""))}
            label_exact = nm in labels or bool(city and (fold(f"{name} {city}") in labels or fold(f"{name}, {city}") in labels))
            name_exact = label_exact or nm in texts      # alias counts only together with the website domain
            dom = bool(it["sites"] & set(src_domains))
            # country missing in Ex Situ (some collections store none): the coordinate has to carry it
            ok_country = (iso in it["isos"]) if iso else (dist is not None and dist <= INST_RADIUS_KM)
            evaluated.append(dict(qid=h["id"], it=it, dist=dist, name_exact=name_exact, label_exact=label_exact, dom=dom, ok_country=ok_country))
        if not evaluated:
            rows.append(row(key, country or "", name, lat, lon, n, confidence="none",
                            reason=f"{len(cand[name])} Wikidata search hits, none an instance of museum / art gallery / library / archives", **base))
            continue
        good = [e for e in evaluated if e["ok_country"] and ((e["dom"] and e["name_exact"]) or
                (e["label_exact"] and e["dist"] is not None and e["dist"] <= INST_RADIUS_KM))]
        pool = good or evaluated
        pool.sort(key=lambda e: (not e["dom"], not e["name_exact"], e["dist"] if e["dist"] is not None else 1e9))
        e = pool[0]
        it = e["it"]
        parts = [f"type: {it['types'] or 'museum-like'}", f"country {'agrees' if e['ok_country'] else 'DOES NOT agree or missing'} ({', '.join(sorted(it['isos'])) or 'none'} vs {iso or 'not stored: coordinate used instead'})",
                 f"website domain {'matches source links (' + ', '.join(sorted(it['sites'] & set(src_domains))) + ')' if e['dom'] else 'does not match source-link domains (' + ', '.join(src_domains) + ')'}",
                 f"name {'equal to the Wikidata label' if e['label_exact'] else 'equal to an alias only' if e['name_exact'] else 'not equal to label or alias'}"]
        if e["dist"] is not None:
            parts.append(f"Wikidata coordinate {e['dist']:.1f} km from the stored institution point")
        conf = "accepted" if good else "review"
        if good and len({g["qid"] for g in good if g["dom"]}) > 1:
            conf = "review"
            parts.append("several candidates pass on website domain")
        rows.append(row(key, country or "", name, lat, lon, n, qid=e["qid"], wikidata_label=it["label"],
                        wikidata_lat=it["lat"] if it["lat"] is not None else "", wikidata_lon=it["lon"] if it["lon"] is not None else "",
                        distance_km=round(e["dist"], 2) if e["dist"] is not None else "", confidence=conf,
                        reason="; ".join(parts), wikidata_types=it["types"],
                        other_candidates="; ".join(x["qid"] for x in pool[1:4]), **base))
    return rows


# ----------------------------------------------------------------------------- reports
def write_csv(path, rows):
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNS, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def summary(path, args, c_rows, s_rows, i_rows, http, size):
    def counts(rs):
        c = Counter(r["confidence"] for r in rs)
        return f"accepted {c['accepted']}, review {c['review']}, none {c['none']} (total {len(rs)})"
    full = args.site_limit == 0
    lines = [f"# Wikidata / GeoNames matching {'full run' if full else 'pilot'}: summary", "",
             "Generated by `etl/wikidata/match_wikidata.py` (read-only; nothing was written to the database). "
             "Data decisions below are desk review, not verified by an institution or the Wikidata community.", "",
             f"- Source: local copy of the production database; GeoNames dump files dated {time.strftime('%Y-%m-%d', time.gmtime((GAZ / 'allcountries' / 'allCountries.zip').stat().st_mtime))}.",
             f"- Thresholds: sites {SITE_RADIUS_KM:g} km, institutions {INST_RADIUS_KM:g} km; exact (case/accent-insensitive) name equality only, no fuzzy matching.",
             f"- Requests: {http.fetched} fetched, {http.cached} from cache, {http.missing} not cached (only with --no-network), {http.retries} retries, {len(http.errors)} failed.", "",
             "## Counts per confidence", "",
             f"- Institutions: {counts(i_rows)}", f"- Countries: {counts(c_rows)}",
             f"- Sites ({"all site-level place groups" if not args.site_limit else f"{args.site_limit} largest site-level place groups"}): {counts(s_rows)}", "",
             "## Size of the full set", ""] + [f"- {k}: {v}" for k, v in size.items()]
    def objs(rs):
        o = Counter()
        for r in rs:
            o[r["confidence"]] += int(r["object_count"] or 0)
        return f"accepted {o['accepted']:,}, review {o['review']:,}, none {o['none']:,} (total {sum(o.values()):,})"
    lines += ["", "## Objects covered per confidence", "",
              "Objects are counted per place group (distinct inventory numbers); site groups do not overlap each other, "
              "country rows count the whole country (its sites included), so country and site totals overlap.", "",
              f"- Institutions: {objs(i_rows)}", f"- Countries (whole country): {objs(c_rows)}", f"- Sites: {objs(s_rows)}"]
    lines += ["", "## Failure patterns", "", "Reasons, site groups not accepted:", ""]
    def kind(r):
        t = r["reason"]
        for k, v in (("no GeoNames record", "no same-named GeoNames record within the radius (regions, provinces, ancient names, non-gazetteer places)"),
                     ("have no Wikidata item", "GeoNames record has no Wikidata item (P1566)"),
                     ("Wikidata label", "Wikidata label differs from every Ex Situ name"),
                     ("no English label", "Wikidata item has no English label"),
                     ("equally ranked", "several equally ranked Wikidata candidates"),
                     ("same feature class", "several GeoNames records of one feature class share the name"),
                     ("country is not an ISO", "country is no ISO country"),
                     ("Wikidata coordinate", "Wikidata coordinate beyond the radius or missing"),
                     ("differs from", "Wikidata country differs")):
            if k in t:
                return v
        return t[:60]
    kc = Counter(); ko = Counter()
    for r in s_rows:
        if r["confidence"] != "accepted":
            k = kind(r); kc[k] += 1; ko[k] += int(r["object_count"] or 0)
    lines += [f"- {k}: {kc[k]} groups, {ko[k]:,} objects" for k, _ in ko.most_common()]
    cc = Counter(); co = Counter(); ct = Counter()
    for r in s_rows:
        ct[r["country"]] += 1
        if r["confidence"] != "accepted":
            cc[r["country"]] += 1; co[r["country"]] += int(r["object_count"] or 0)
    lines += ["", "Countries with most objects in non-accepted site groups (not accepted / all site groups):", ""]
    lines += [f"- {c}: {cc[c]}/{ct[c]} groups, {n:,} objects" for c, n in co.most_common(15)]
    inst_total, inst_fail = Counter(), Counter()
    for r in s_rows:
        for i in r.get("_insts", []):
            inst_total[i] += 1
            if r["confidence"] != "accepted":
                inst_fail[i] += 1
    lines += ["", "Collections (institutions) whose site groups fail most (site groups the institution contributes objects to; a group counts for every institution in it):", ""]
    lines += [f"- {i}: {inst_fail[i]}/{inst_total[i]} groups not accepted" for i, _ in sorted(inst_fail.items(), key=lambda kv: -kv[1])[:12]]
    review = sorted([r for r in c_rows + s_rows + i_rows if r["confidence"] == "review"], key=lambda r: -int(r["object_count"] or 0))[:30]
    lines += ["", "## 30 largest review cases", "", "| key | objects | reason |", "|---|---|---|"]
    lines += [f"| {r['key']} | {r['object_count']} | {str(r['reason'])[:200].replace('|', '/')} |" for r in review]
    acc = [r for r in s_rows if r["confidence"] == "accepted"]

    def doubt(r):
        m = re.search(r"([\d.]+) km from the Ex Situ point;", r["reason"])
        gd = float(m.group(1)) if m else 0.0
        return -(max(gd, float(r["distance_km"] or 0)) + (10 if r["other_candidates"] else 0) + (8 if "historical/variant" in r["reason"] else 0))
    lines += ["", "## 25 most doubtful accepted sites (for desk review)", "",
              "Ranked by the larger of the GeoNames / Wikidata distance, plus a penalty for other passing candidates and for a match through a historical name or spelling variant.", "",
              "| key | QID | Wikidata label | distance km | other candidates |", "|---|---|---|---|---|"]
    lines += [f"| {r['key']} | {r['qid']} | {r['wikidata_label']} | {r['distance_km']} | {r['other_candidates']} |" for r in sorted(acc, key=doubt)[:25]]
    lines += ["", "## Errors", ""] + ([f"- {e}" for e in sorted(set(http.errors))] or ["- none"])
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--site-limit", type=int, default=200, help="largest site-level place groups to match (0 = all)")
    ap.add_argument("--no-network", action="store_true", help="use the on-disk cache only; report what is missing")
    ap.add_argument("--overwrite", action="store_true", help="replace report files of an earlier run of this script")
    ap.add_argument("--out-suffix", default="", help="e.g. full: wikidata_match_places_full.csv")
    ap.add_argument("--out-prefix", default="wikidata_match", help="report file prefix inside etl/reports/")
    args = ap.parse_args()

    sfx = f"_{args.out_suffix}" if args.out_suffix else ""
    outs = [REPORTS / f"{args.out_prefix}_places{sfx}.csv", REPORTS / f"{args.out_prefix}_institutions{sfx}.csv",
            REPORTS / f"{args.out_prefix}_summary{sfx}.md"]
    if not args.overwrite and any(p.exists() for p in outs):
        sys.exit("report files exist already; use --overwrite for your own earlier run or --out-prefix")
    REPORTS.mkdir(exist_ok=True)
    http = Http(network=not args.no_network)
    if not args.no_network:   # stop instead of producing results from a partial cache
        for url in ("https://www.wikidata.org/w/api.php?action=query&meta=siteinfo&format=json",):
            if http.get(url + "&_probe=" + str(int(time.time()))) is None:
                sys.exit("Wikidata is not reachable: " + "; ".join(http.errors))
    isomap = load_country_info()
    conn = db_connect()
    countries, sites, insts, hosts = load_exsitu(conn)
    conn.close()
    sites.sort(key=lambda s: -s["n"])
    pilot_sites = sites if args.site_limit == 0 else sites[:args.site_limit]
    print(f"{len(insts)} institutions, {len(countries)} countries, {len(sites)} site groups (pilot {len(pilot_sites)})", file=sys.stderr)

    i_rows = match_institutions(http, insts, hosts, isomap)
    c_rows = match_countries(http, countries, isomap)
    s_rows = match_sites(http, pilot_sites, isomap)
    by_key = {f"country={x['country']}&site={x['label']}": x["insts"] for x in pilot_sites}
    for r in s_rows:
        r["_insts"] = by_key.get(r["key"], [])
    write_csv(outs[0], c_rows + s_rows)
    write_csv(outs[1], i_rows)
    with_pt = sum(1 for s in sites if s["pt"])
    size = {"institutions": len(insts), "countries (distinct country_en)": len(countries), "site-level place groups": len(sites),
            "site groups with a point": with_pt, "objects in the site groups": sum(s["n"] for s in sites),
            "estimated Wikidata requests, full run": f"{len(insts) + 2 + math.ceil(with_pt * 1.3 / SPARQL_BATCH) + 1} (institution search 1 per institution; SPARQL in batches of {SPARQL_BATCH} GeoNames ids)",
            "estimated time, full run": "about 2 minutes of request time at 1 request/second, plus one pass over the GeoNames dump (about 1 to 3 minutes, no HTTP)"}
    summary(outs[2], args, c_rows, s_rows, i_rows, http, size)
    print(f"wrote {', '.join(str(p.relative_to(ROOT)) for p in outs)}", file=sys.stderr)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Resolve Penn Museum records from the public CSV and record pages, without a database."""

from __future__ import annotations

import argparse
import csv
import fcntl
import json
import math
import random
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from html.parser import HTMLParser
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sources.scrape_wmw import stable_object_id

ETL = Path(__file__).resolve().parents[1]
DATA = ETL / "data" / "penn"
GAZETTEER = ETL / "data" / "gazetteer"
REVIEW = Path(__file__).with_name("place_review_penn.json")
BASE = "https://collections.penn.museum"
CSV_NAME = "Penn_Museum_Collections_Data.csv"
CSV_URL = f"{BASE}/collections/assets/data/{CSV_NAME}"
RECORD_URL = re.compile(r"https://collections\.penn\.museum/collections/object/([0-9]+)")
IMAGE_PATH = re.compile(r"/collections/assets/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+_800\.jpg")
SECTIONS = {"African", "Oceanian"}


@dataclass(frozen=True)
class Group:
    """Curatorial sections resolved together, with their own cache, lock and report files."""
    name: str
    sections: frozenset
    prefix: str
    report: str

    def file(self, name):
        return f"{self.prefix}_{name}"


AFRICAN_OCEANIAN = Group("african-oceanian", frozenset(SECTIONS), "penn", "penn_phase1_report.json")
AMERICAN = Group("american", frozenset({"American"}), "penn_american", "penn_american_report.json")
GROUPS = {group.name: group for group in (AFRICAN_OCEANIAN, AMERICAN)}
PILOT_SIZE = 200
SEED = 20261223
# Stone waste flakes, almost all from one excavation; listed in penn_left_out.json, not fetched.
LEFT_OUT_NAMES = {"debitage"}
RETRY_WAITS = (5, 15, 45, 120)
MAX_SKIPS_IN_A_ROW = 5
RIGHTS = "https://www.penn.museum/about/statements-and-policies/terms-and-conditions"
BOT_CHECK = re.compile(
    r"cf-mitigated|/cdn-cgi/challenge-platform|cf-chl-|\b(?:g-recaptcha|h-captcha)\b|"
    r"verify (?:that )?you are (?:a )?human|checking your browser|"
    r"<title[^>]*>\s*(?:just a moment|access denied|attention required|request blocked)",
    re.I,
)
NOTICE = re.compile(
    r"culturally sensitive|cultural sensitivity|sensitive (?:content|material|image|information)|"
    r"content (?:warning|notice)|sensitivity (?:warning|notice)|"
    r"(?:images?|record|object) (?:has|have) been (?:withheld|restricted)|"
    r"restricted (?:image|content|access)|traditional knowledge label",
    re.I,
)
REMAINS = re.compile(
    r"\b(?:human (?:remains|bones?|teeth|tooth|hair|skin|skulls?)|skeletal remains|"
    r"skulls?|crania|cranium|calvari[au]|mandibles?|mumm(?:y|ies|ified)|"
    r"shrunken heads?|human sacrifice|reliquar(?:y|ies))\b",
    re.I,
)
SENSITIVE_LABEL = re.compile(r"(?:sensitive|sensitivity|content-notice|content-warning|tk-label)", re.I)
CSV_REQUIRED = {
    "Record URL", "identifier", "curatorialSection", "objectName", "title", "description",
    "placeName", "siteName", "locus", "creditLine", "creator", "dateMade",
}


class StopFetch(Exception):
    """Stop the run and preserve its completed cache entries."""


class SkipPage(Exception):
    """Leave one page out of the cache; a later run tries it again."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class PennClient:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.last_request = float("-inf")

    def get(self, url):
        """Read a page, retrying network errors and 5xx. 403, 429 and bot checks stop at once."""
        for wait in (*RETRY_WAITS, None):
            try:
                return self.get_once(url)
            except SkipPage as exc:
                if wait is None:
                    raise
                print(f"  {exc}; retry in {wait} s", flush=True)
                time.sleep(wait)

    def get_once(self, url):
        delay = 1.0 - (time.monotonic() - self.last_request)
        if delay > 0:
            time.sleep(delay)
        self.last_request = time.monotonic()
        try:
            with self.opener.open(Request(url, headers={"User-Agent": "Ex Situ"}), timeout=90) as response:
                if response.headers.get("cf-mitigated"):
                    raise StopFetch(f"Bot check at {url}")
                body = response.read()
        except HTTPError as exc:
            with exc:
                if exc.code in (403, 429):
                    raise StopFetch(f"HTTP {exc.code} at {url}") from exc
                if exc.headers.get("cf-mitigated") or BOT_CHECK.search(exc.read(65536).decode("utf-8", "replace")):
                    raise StopFetch(f"Bot check at {url} (HTTP {exc.code})") from exc
                if exc.code in (404, 410) and RECORD_URL.fullmatch(url):
                    return exc.code, ""
                if exc.code >= 500:
                    raise SkipPage(f"HTTP {exc.code} at {url}") from exc
                raise StopFetch(f"HTTP {exc.code} at {url}") from exc
        except (URLError, HTTPException, OSError) as exc:
            raise SkipPage(f"Request failed at {url}: {exc}") from exc
        return 200, body.decode("utf-8-sig", "replace")


class RecordPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.record = False
        self.in_content = False
        self.in_footer = False
        self.hidden = None
        self.text = []
        self.labels = set()
        self.in_label = False
        self.panel = None
        self.label = []
        self.image = None
        self.notice = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = (attrs.get("class") or "").split()
        if attrs.get("id") == "maincontent":
            self.in_content = True
        if tag == "footer":
            self.in_footer = True
        if not self.in_content or self.in_footer:
            return
        if tag == "section" and "collections-object" in classes:
            self.record = True
        if tag in {"script", "style"}:
            self.hidden = tag
        if SENSITIVE_LABEL.search(" ".join([*classes, attrs.get("id") or ""])):
            self.notice = True
        if "tab-panel" in classes:
            self.panel = attrs.get("id")
        if tag == "td" and "left" in classes and self.panel == "tab1":
            self.in_label = True
            self.label = []
        if tag == "img" and "obj-image" in classes:
            src = urlsplit(urljoin(BASE, attrs.get("src") or ""))
            if src.scheme == "https" and src.netloc == urlsplit(BASE).netloc and IMAGE_PATH.fullmatch(src.path):
                self.image = src.geturl()

    def handle_endtag(self, tag):
        if tag == self.hidden:
            self.hidden = None
        if tag == "td" and self.in_label:
            self.labels.add(" ".join(" ".join(self.label).split()))
            self.in_label = False

    def handle_data(self, data):
        if self.in_content and not self.in_footer and not self.hidden:
            self.text.append(data)
            if self.in_label:
                self.label.append(data)


def parse_page(page, more=None):
    """more: further reasons for review with the words that call for them (the American section)."""
    if BOT_CHECK.search(page):
        raise StopFetch("Bot check in record page")
    parser = RecordPage()
    parser.feed(page)
    parser.close()
    text = " ".join(" ".join(parser.text).split())
    has_notice = parser.notice or NOTICE.search(text)
    if not parser.record or ("Object Number" not in parser.labels and not has_notice):
        raise SkipPage("Unrecognized Penn Museum record page")
    reasons, words = [], []
    if has_notice:
        reasons.append("record sensitivity notice")
        words += [match[0].casefold() for match in NOTICE.finditer(text)] or ["page markup"]
    if REMAINS.search(text):
        reasons.append("possible human remains")
        words += [match[0].casefold() for match in REMAINS.finditer(text)]
    for reason, pattern in (more or {}).items():
        if found := [match[0].casefold() for match in pattern.finditer(text)]:
            reasons.append(reason)
            words += found
    return {
        "image_url": parser.image,  # map holds back records with a museum notice
        "image_found": parser.image is not None,
        "page_fields": sorted(parser.labels - {""}),
        "photo_credit_shown": "courtesy of the penn museum" in text.casefold(),
        "review_reasons": reasons,
        "review_words": sorted(set(words)),
    }


def phase_rows(path, sections=SECTIONS):
    csv.field_size_limit(2**24)
    rows = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        missing = CSV_REQUIRED - set(reader.fieldnames or [])
        if missing:
            raise ValueError(f"CSV fields missing: {', '.join(sorted(missing))}")
        for row in reader:
            if row["curatorialSection"] not in sections:
                continue
            url = row["Record URL"]
            if not RECORD_URL.fullmatch(url or "") or url in rows or not row["identifier"]:
                raise ValueError(f"Invalid phase 1 record URL or identifier on CSV line {reader.line_num}")
            rows[url] = row
    if not rows:
        raise ValueError("The CSV contains no phase 1 records")
    return rows


def left_out(row):
    return (row.get("objectName") or "").strip().casefold() in LEFT_OUT_NAMES


def selection(rows, full):
    if full:
        return sorted(url for url, row in rows.items() if not left_out(row))
    urls = sorted(rows)
    return random.Random(SEED).sample(urls, min(PILOT_SIZE, len(urls)))


def read_cache(path, repair=False):
    entries = {}
    if not path.exists():
        return entries
    with path.open("rb+" if repair else "rb") as stream:
        while line := stream.readline():
            if not line.endswith(b"\n"):
                if repair:
                    stream.seek(-len(line), 1)
                    stream.truncate()
                break
            entry = json.loads(line)
            entries[entry["url"]] = entry
    return entries


def fetch(urls, path, more=None):
    cache = read_cache(path, repair=True)
    # Entries cached before image links of held records were kept are read again.
    stale = {url for url, entry in cache.items() if entry.get("image_found") and not entry.get("image_url")}
    pending = [url for url in urls if url not in cache or url in stale]
    print(f"{len(urls):,} selected, {len(urls) - len(pending):,} cached, {len(pending):,} to fetch", flush=True)
    client = PennClient()
    skipped = in_a_row = 0
    with path.open("a", encoding="utf-8") as stream:
        for index, url in enumerate(pending, 1):
            try:
                status, body = client.get(url)
                entry = parse_page(body, more) if status == 200 else {}
            except StopFetch as exc:
                raise StopFetch(f"{exc} ({url})") from exc
            except SkipPage as exc:
                skipped += 1
                in_a_row += 1
                print(f"  skipped {url}: {exc}", flush=True)
                if in_a_row == MAX_SKIPS_IN_A_ROW:
                    raise StopFetch(f"{in_a_row} pages in a row could not be read") from exc
                continue
            in_a_row = 0
            stream.write(json.dumps({"url": url, "status": status, **entry}, ensure_ascii=False) + "\n")
            stream.flush()
            if index % 20 == 0 or index == len(pending):
                print(f"  {time.strftime('%H:%M:%S')} {index:,}/{len(pending):,} fetched, {skipped} skipped", flush=True)
    print(f"Done. {skipped} skipped pages; run fetch again to retry them.", flush=True)


# Penn country labels and older country names with a single modern counterpart.
# Bare "Congo", "Micronesia", and "Samoa Islands" can refer to wider areas.
COUNTRY_ALIASES = {
    "Philippine Islands": "PH", "Fiji Islands": "FJ", "Tonga Islands": "TO",
}
NO_MAP_LABEL = {"RE": "Reunion"}  # spelled as existing records do; the map draws no label for it
FORMER_COUNTRIES = {
    "Zaire": "CD", "Belgian Congo": "CD", "Congo Free State": "CD",
    "New Hebrides": "VU", "Dahomey": "BJ", "Southwest Africa": "NA",
    "Portuguese West Africa": "AO",
}
AMBIGUOUS_COUNTRIES = {"congo", "french congo", "micronesia", "samoa islands"}
# Limit source note passthrough to checked geographic descriptions and locus codes.
# Route other source notes to review by URL and field name so names cannot leak.
REVIEWED_NOTES = {
    "Apayao", "Ifugao", "Kalinga", "Labogai census district,Hegeturu Community",
    "Sidi Abderrahman Cunette", "Sidi Abderrahman Extension",
}
LOCUS_CODE = re.compile(r"[A-Z]?-?[0-9][0-9. /–-]*", re.ASCII)
UNCERTAIN = re.compile(r"\b(?:uncertain|possibly|probably|unknown)\b|\?", re.I)
AREA_WORD = re.compile(r"\b(?:province|district|region|division|state|coast|river|mountains|islands)$", re.I)
INSTITUTION = {
    "institution_name": "Penn Museum",
    "institution_place": "Philadelphia, United States",
    "institution_latitude": 39.9492,
    "institution_longitude": -75.1914,
    "institution_city_en": "Philadelphia",
    "institution_country_en": "United States",
}


def name_key(text):
    return unicodedata.normalize("NFC", text.strip()).casefold()


def place_parts(raw):
    # Penn uses commas for hierarchy and backslash-comma for a literal comma.
    return [part.replace(r"\,", ",").strip() for part in re.split(r"(?<!\\),", raw) if part.strip()]


@dataclass(frozen=True)
class Country:
    code: str
    label: str
    geoname_id: str


@dataclass(frozen=True)
class Lookup:
    """One name to look up in GeoNames inside one country."""
    country: Country
    name: str


def countries_by_code(names):
    return {country.code: country for group in names.values() for country in group}


def read_countries(gazetteer):
    map_path = ETL.parent / "frontend" / "public" / "country-labels.geojson"
    labels = {item["properties"]["id"]: item["properties"]
              for item in json.loads(map_path.read_text(encoding="utf-8"))["features"]}
    codes = {}
    names = defaultdict(set)
    with (gazetteer / "countryInfo.txt").open(encoding="utf-8") as stream:
        for line in stream:
            if not line.strip() or line.startswith("#"):
                continue
            fields = line.rstrip("\r\n").split("\t")
            code, iso3, source_name = fields[0], fields[1], fields[4]
            props = labels.get({"PS": "PSX", "XK": "KOS", "SS": "SDS"}.get(code, iso3))
            if props is None and code in NO_MAP_LABEL:
                props = {"name": NO_MAP_LABEL[code], "keys": NO_MAP_LABEL[code].casefold()}
            if props is None:
                continue
            country = Country(code, props["name"], fields[16])
            codes[code] = country
            for alias in (source_name, country.label, *props["keys"].split("|")):
                names[name_key(alias)].add(country)
    for alias, code in (COUNTRY_ALIASES | FORMER_COUNTRIES).items():
        names[name_key(alias)].add(codes[code])
    for alias in AMBIGUOUS_COUNTRIES:
        names.pop(alias, None)
    return names


@dataclass(frozen=True)
class GeoName:
    id: str
    name: str
    latitude: float
    longitude: float
    feature_class: str
    feature_code: str
    admin1: str = ""
    admin2: str = ""
    population: int = 0


def exact_places(gazetteer, lookups):
    """GeoNames entries whose name or alternate name is exactly one asked for, inside its country."""
    names_by_country = defaultdict(set)
    for lookup in lookups:
        names_by_country[lookup.country.code].add(name_key(lookup.name))
    places = defaultdict(dict)
    if not names_by_country:
        return places
    with ZipFile(gazetteer / "allcountries" / "allCountries.zip") as archive, archive.open("allCountries.txt") as stream:
        for line in stream:
            fields = line.split(b"\t", 10)
            cc = fields[8].decode("ascii")
            wanted = names_by_country.get(cc)
            if not wanted:
                continue
            keys = {name_key(value.decode("utf-8")) for value in (*fields[1:3], *fields[3].split(b","))} & wanted
            if not keys:
                continue
            gid = fields[0].decode("ascii")
            admin = fields[10].decode("utf-8").split("\t")
            point = GeoName(gid, fields[1].decode("utf-8"), float(fields[4]), float(fields[5]),
                            fields[6].decode("ascii"), fields[7].decode("ascii"), admin[0],
                            admin[1] if len(admin) > 1 else "", int(admin[4] or 0) if len(admin) > 4 else 0)
            for key in keys:
                places[(cc, key)][gid] = point
    return places


@dataclass(frozen=True)
class Placed:
    """Where a record goes on the map: level, label and point, with the reasons it needs review."""
    level: str
    country: str | None = None
    label: str | None = None
    point: tuple[float, float] | None = None
    source: str | None = None
    former_name: str | None = None
    issue: str | None = None
    candidates: tuple[GeoName, ...] = ()
    region: str | None = None  # first-level region code ("US.OH"), American section only
    city: str | None = None  # the town's own name when the label also names its state


ISLANDS = {"ISL", "ISLS", "ISLET", "ATOL"}
FEATURES = {"RPDS", "FLLS", "PAN", "BAY", "INLT", "LK", "LKS", "MT", "MTS", "PEN", "SAND", "CAPE", "PRK"}
MARK = re.compile(r"\s*\(uncertain\)|\s*\?", re.I)


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def pick(candidates, focus):
    """One place out of several GeoNames entries of one name, or None when it stays a choice between places."""
    towns = [p for p in candidates if p.feature_class == "P" and p.feature_code not in {"PPLH", "PPLQ", "PPLX", "PPLW"}]
    islands = [p for p in candidates if p.feature_code in ISLANDS]
    regions = [p for p in candidates if p.feature_code in {"ADM1", "ADM2", "ADM3", "RGN"}]
    if AREA_WORD.search(focus):
        towns = []  # "Katanga Province" is an alternate name of several villages
    if len(candidates) == 1 and candidates[0].feature_code in FEATURES:
        return "region or island", candidates[0]
    capitals = [p for p in towns if p.feature_code in {"PPLC", "PPLA"}]
    if len(capitals) == 1 and "island" not in focus.casefold():
        return "settlement", capitals[0]
    usable = towns + islands + regions
    if not usable:
        return None
    if any(km((a.latitude, a.longitude), (b.latitude, b.longitude)) > 60 for a in usable for b in usable):
        first_level = [p for p in regions if p.feature_code == "ADM1"]
        far_towns = [p for p in towns if first_level and p.admin1 != first_level[0].admin1]
        return ("region or island", first_level[0]) if len(first_level) == 1 and not towns and not far_towns else None
    if len(towns) == 1 and "island" not in focus.casefold():
        return "settlement", towns[0]
    if towns and "island" not in focus.casefold():
        return None
    order = {"ISL": 0, "ISLS": 1, "ATOL": 1, "ISLET": 1, "ADM1": 2, "ADM2": 3, "RGN": 4, "ADM3": 5}
    chosen = min(islands + regions, key=lambda p: (order[p.feature_code], int(p.id)), default=None)
    return ("region or island", chosen) if chosen else None


class Review:
    """place_review_penn.json: the path parts and full values the exact lookup cannot place."""

    def __init__(self, path=REVIEW):
        data = json.loads(path.read_text(encoding="utf-8"))
        self.terms = {name_key(k): v for k, v in data["terms"].items()}
        self.broad = {name_key(k) for k in data["broad"]}
        self.texts = data["texts"]
        self.country_points = data["country_points"]
        self.labels = data["labels"]
        self.existing_points = data["existing_points"]

    def read(self, raw, countries):
        """-> (country code, Country or None, [(part, uncertain)] from the most precise up, issue)."""
        if re.search(r"\s(?:or|and/or)\s|\s/\s", raw, re.I):
            return None, None, [], "alternative source places"
        parts, found, dropped = [], {}, set()
        uncertain_country, certain = False, set()
        for part in place_parts(raw):
            uncertain, text = bool(UNCERTAIN.search(part)), MARK.sub("", part).strip()
            key = name_key(text)
            named = countries.get(key, ())
            if key in self.broad and not named:
                continue
            if named:
                uncertain_country |= uncertain
                certain.update(c.code for c in named)
                found.update({c.code: c for c in named})
                if key in self.terms:
                    parts.append((text, uncertain))
                continue
            qualifier = re.fullmatch(r"(.+),\s*([^,]+)", text) or re.fullmatch(r"(.+) \(([^()]+)\)", text)
            if key not in self.terms and qualifier:
                text = qualifier[1]
                key = name_key(text)
            term = self.terms.get(key)
            if term:
                found.setdefault(term["cc"], None)
                if not uncertain:
                    certain.add(term["cc"])
                dropped.update(term.get("not_in", ()))
            parts.append((text, uncertain))
        codes = set(found) - dropped
        if not codes:
            return None, None, [], "no single present-day country in the source" if raw.strip() else "missing placeName"
        if len(codes) > 1:
            return None, None, [], "multiple source countries"
        code = codes.pop()
        uncertain_country |= code not in certain
        parts.reverse()
        if sum(u for _, u in parts) > 1:
            parts = [p for p in parts if not p[1]]  # several doubtful places: none is chosen
        return code, found[code], parts, "uncertain" if uncertain_country else None

    def lookups(self, raw, countries, by_code):
        code, _, parts, _ = self.read(raw, countries)
        if code in by_code and code not in {"IL", "PS"}:
            return [Lookup(by_code[code], text) for text, _ in parts]
        return []

    def place(self, raw, countries, by_code, places):
        """The place, under the label and point existing records use for it."""
        placed = self.source_place(raw, countries, by_code, places)
        if not placed.label:
            return placed
        name = placed.label.removesuffix("?")
        label = self.labels.get(name, name)
        placed = replace(placed, label=label + placed.label[len(name):])
        point = self.existing_points.get(f"{label}|{placed.country}")
        if point:
            placed = replace(placed, point=tuple(point), source=f"{placed.source}; point of existing records")
        return placed

    def source_place(self, raw, countries, by_code, places):
        if raw in self.texts:
            text = self.texts[raw]
            if "unlocated" in text:
                return Placed("unresolved", issue=text["unlocated"])
            return Placed(text["level"], by_code[text["cc"]].label, text["label"], tuple(text["point"]), text["source"])
        code, _, parts, note = self.read(raw, countries)
        if code is None:
            return Placed("unresolved", issue=note)
        if code in {"IL", "PS"}:
            return Placed("unresolved", issue="needs existing territorial review")
        country, missed, held = by_code[code].label, [], ()
        for index, (text, uncertain) in enumerate(parts):
            mark = "?" if uncertain or note == "uncertain" else ""
            term = self.terms.get(name_key(text))
            issue = f"placed at a wider area; not found: {', '.join(missed)}" if missed else None
            if term and "point" in term:
                return Placed(term.get("level", "region or island"), country, term["label"] + mark, tuple(term["point"]),
                              term["source"], term.get("former_name"), issue, held)
            if term:
                continue  # stands for the country
            hits = list(places.get((code, name_key(text)), {}).values())
            limits = [self.terms[name_key(t)] for t, _ in parts[index + 1:] if name_key(t) in self.terms]
            limits = [t for t in limits if "point" in t and "radius_km" in t][:1]
            hits = [p for p in hits if all(km((p.latitude, p.longitude), t["point"]) <= t["radius_km"] for t in limits)]
            # A first-level region named above it ("Victoria, Portland") tells namesakes apart.
            for parent, _ in parts[index + 1:]:
                above = {p.admin1 for p in places.get((code, name_key(parent)), {}).values()
                         if p.feature_code == "ADM1" and p.admin1}
                if len(above) == 1:
                    hits = [p for p in hits if p.admin1 in above]
            chosen = pick(hits, text)
            if chosen:
                level, point = chosen
                others = f"; {len(hits)} entries of this name" if len(hits) > 1 else ""
                name = text if point.feature_code in FEATURES or len(hits) == 1 and name_key(text) in name_key(point.name) else point.name
                return Placed(level, country, name + mark, (point.latitude, point.longitude),
                              f"GeoNames {point.id} ({point.feature_code}){others}", None, issue, held)
            missed.append(text)
            held = held or tuple(sorted(hits, key=lambda p: p.id)[:8])
        point = self.country_points.get(country)
        issue = f"country level; not found: {', '.join(missed)}" if missed else None
        former = next((p for p in place_parts(raw) if FORMER_COUNTRIES.get(p) == code), None)
        former = former or next((t for t, _ in parts if self.terms.get(name_key(t), {}).get("former_name")), None)
        return Placed("country", country, country + ("?" if note == "uncertain" else ""), tuple(point) if point else None,
                      "Ex Situ country point" if point else None, former, issue, held)

# --- American section -------------------------------------------------------------------------
# Its paths name states, counties and towns in no fixed order ("Alaska,Utkiavik,Point Barrow
# Region"; "Colorado,Arizona,Utah"), so every part is read first and the most precise place
# that agrees with the countries, states and counties named beside it is used.
UNCERTAIN_MARK = re.compile(r"\s*\(uncertain\)|\s*\?|\buncertain\s+|\s+uncertain\b", re.I)
QUALIFIED = re.compile(r"(.+?)\s*\(([^()]+)\)")
DIRECTION = re.compile(
    r"(?:(?:far|upper|lower|central|west central|east central|south central|north central|coastal|interior|"
    r"(?:north|south)?(?:east|west)(?:ern)?|north(?:ern)?|south(?:ern)?)\s+)+(.+)", re.I)
NEAR = re.compile(r"(?:near|vicinity of|close to|around)\s+(?:the\s+)?(.+)|(.+?)\s+(?:area|region|vicinity)", re.I)
TYPE_BEFORE = re.compile(r"(department|province|state|district|municipality|municipio|parish) of (?:the )?(.+)", re.I)
TYPE_AFTER = re.compile(r"(.+?) (department|province|state|district|municipality|parish|county|borough|township)", re.I)
# Kind of area named by the source -> the GeoNames codes that may stand for it, never a town.
AREA_CODES = {
    "department": {"ADM1", "ADM2"}, "province": {"ADM1", "ADM2"}, "state": {"ADM1"},
    "district": {"ADM1", "ADM2", "ADM3"}, "municipality": {"ADM2", "ADM3"}, "municipio": {"ADM2", "ADM3"},
    "parish": {"ADM1", "ADM2"}, "county": {"ADM2"}, "borough": {"ADM2"}, "township": {"ADM3"},
}
NATURAL = [
    (re.compile(r"\b(?:reservation|reserve)$", re.I), {"RESV", "ADMD", "AREA"}),
    (re.compile(r"\b(?:island|islands|isla|ilha|isle|archipelago)\b", re.I), ISLANDS),
    (re.compile(r"^(?:lake|lago|laguna)\b|\b(?:lake|lakes|pond)$", re.I), {"LK", "LKS", "LGN", "RSV"}),
    (re.compile(r"^(?:cape|point|punta|cabo) |\b(?:cape|point)$", re.I), {"CAPE", "PT"}),
    (re.compile(r"\b(?:bay|sound|inlet|cove|harbor|harbour|gulf|bight)\b", re.I), {"BAY", "INLT", "SD", "HBR", "COVE", "GULF", "SEA"}),
    (re.compile(r"\b(?:peninsula)\b", re.I), {"PEN", "CAPE"}),
    (re.compile(r"^(?:mount|mt\.?|cerro) |\b(?:mountain|mountains|mesa|butte|peak|hill|hills)$", re.I), {"MT", "MTS", "PK", "MESA", "BUTE", "HLL", "HLLS"}),
    (re.compile(r"\bcanyon$", re.I), {"VAL", "CNYN"}),
    (re.compile(r"\bswamp$", re.I), {"SWMP"}),
    (re.compile(r"\bcave$", re.I), {"CAVE"}),
]
# Linear features and wide valleys have no point of their own; the area named beside them is used.
NO_POINT = re.compile(
    r"^(?:rio|river)\b|\b(?:river|rivers|creek|run|slough|fork|branch|brook|valley|drainage|basin|headwaters|"
    r"coast|strait|straits|culture area|farm|ranch|property|place|site|mound|mounds|ruin|ruins|cemetery|"
    r"quarry|road|street|house|midden|shellheep|shellheap|rockshelter|village site)\b", re.I)
TOWN_CODES_OUT = {"PPLH", "PPLQ", "PPLX", "PPLW"}
WIDE_CODES = {"BAY", "INLT", "SD", "GULF", "SEA", "PEN", "ISLS", "MTS", "RESV", "ADMD", "AREA", "SWMP"}
SAINT = re.compile(r"(?:San|Santa|Santo|Saint|St\.?) ", re.I)
SAME_KM = 5
LARGE = {"US.AK", "CA.14", "CA.13", "BR.04", "BR.16"}
CONFLICT_KM = {1: 60, 2: 400, 3: 150}  # how far a place may lie from the point of a wider area named beside it


def spread(points):
    return max((km(a, b) for a in points for b in points), default=0)


@dataclass(frozen=True)
class Part:
    text: str
    base: str
    qualifier: str | None
    uncertain: bool

    @property
    def names(self):
        return tuple(dict.fromkeys((name_key(self.text), name_key(self.base))))


@dataclass(frozen=True)
class Found:
    """One path part with a point. Rank 0: a town; 1: a township, small island or landmark; 2: a bay, archipelago,
    reservation or mountain range; 3: a county or province."""
    part: Part
    rank: int
    label: str
    point: tuple[float, float]
    source: str
    region: str | None = None
    county: str | None = None
    former_name: str | None = None
    level: str = "region or island"
    reach: int | None = None  # km from the point of a large island to its ends


class AmericanReview(Review):
    """The "american" table of place_review_penn.json, for the American curatorial section."""

    def __init__(self, path=REVIEW):
        data = json.loads(path.read_text(encoding="utf-8"))
        self.table = table = data["american"]
        self.country_points = data["country_points"] | table["country_points"]
        self.country_names = {name_key(k): v for k, v in table["countries"].items()}
        self.broad = {name_key(k) for k in table["broad"]}
        self.loci = {name_key(k) for k in table["loci"]}
        self.texts = table["texts"]
        self.terms = {name_key(k): v if isinstance(v, list) else [v] for k, v in table["terms"].items()}
        self.wide_regions = {name_key(k): v for k, v in table["wide_regions"].items()}
        self.read_as = table["read_as"]  # paths without a country, with the country and state added
        self.regions = table["regions"]
        self.extra_countries = table["extra_countries"]
        self.renamed = {(name_key(k), point): former for k, (point, former) in table["renamed"].items()}
        self.other_names = set()  # matches refused because only an alternate name of GeoNames fits
        self.region_names = defaultdict(set)
        for code, region in self.regions.items():
            for name in (region["label"], *region.get("names", ())):
                for key in (name, "".join(c for c in unicodedata.normalize("NFD", name) if not unicodedata.combining(c))):
                    self.region_names[name_key(key)].add(code)

    def add_countries(self, countries):
        """Overseas territories that exsitu lists on their own but the map has no country label for."""
        for code, name in self.extra_countries.items():
            countries[name_key(name)] = {Country(code, name, "")}
        return countries

    @staticmethod
    def parts(raw):
        found = []
        for text in place_parts(raw):
            uncertain = bool(UNCERTAIN.search(text))
            text = " ".join(UNCERTAIN_MARK.sub(" ", text).split()).replace("( ", "(").replace(" )", ")")
            match = QUALIFIED.fullmatch(text) or re.fullmatch(r"(.+?),\s*([^,]+)", text)
            found.append(Part(text, match[1] if match else text, match[2] if match else None, uncertain))
        return found

    def region_codes(self, name, codes=()):
        """First-level regions of that name; "Department of X" and "X State" are read as X."""
        name = MARK.sub("", name)
        match = TYPE_BEFORE.fullmatch(name)
        typed = match and match[1].casefold() in {"department", "province", "state"}
        after = TYPE_AFTER.fullmatch(name)
        names = [name] + ([match[2]] if typed else []) + (
            [after[1]] if after and after[2].casefold() in {"department", "province", "state"} else [])
        found = {code for n in names for code in self.region_names.get(name_key(n), ())}
        return {code for code in found if not codes or code[:2] in codes}

    def qualifier_region(self, part, codes, countries):
        """"Duncan (Arizona)" names a state; "David (Panama)" only repeats the country."""
        if not part.qualifier or self.country(Part(part.qualifier, part.qualifier, None, False), countries):
            return set()
        return self.region_codes(part.qualifier, codes)

    def country(self, part, countries):
        for key in part.names:
            if key in self.country_names:
                return self.country_names[key]
            named = countries.get(key, ())
            if len(named) == 1 and not (key == "georgia"):
                return next(iter(named)).code
        return None

    def read(self, raw, countries):
        """Sort the path: country codes, first-level regions, parts that need a place, and uncertain wider parts."""
        codes, regions, deep, doubtful = {}, {}, [], set()
        parts = self.parts(raw)
        for part in parts:
            if code := self.country(part, countries):
                codes[code] = codes.get(code, True) and part.uncertain
        rest = [p for p in parts if not self.country(p, countries)]
        for part in rest:
            if any(key in self.broad or key in self.loci for key in part.names):
                continue
            own = [t for key in part.names for t in self.terms.get(key, ())]
            if own and (not codes or any(t["cc"] in codes for t in own)):
                deep.append(part)
                continue
            match = DIRECTION.fullmatch(part.base)
            wide = self.region_codes(part.base, codes) or self.region_codes(part.text, codes)
            if not wide and match and not own:
                inner = Part(match[1], match[1], None, part.uncertain)
                if any(key in self.broad for key in inner.names):
                    continue
                if code := self.country(inner, countries):
                    codes[code] = codes.get(code, True) and part.uncertain
                    continue
                wide = self.region_codes(match[1], codes)
            if not wide and set(codes) <= {"US", "CA", "RU"}:  # "Canada,Alaska": two countries
                wide = {code for code in self.region_names.get(name_key(part.text), ()) if code[:2] in {"US", "CA"}}
            if not codes:  # without a country, only states and provinces of the US and Canada are read by name
                wide = {code for code in wide if code[:2] in {"US", "CA"}}
            if len(wide) == 1:
                code = next(iter(wide))
                regions[code] = regions.get(code, True) and part.uncertain
            else:
                deep.append(part)
        for part in deep:
            for term in [t for key in part.names for t in self.terms.get(key, ())]:
                if not codes and not regions and len(self.terms.get(name_key(part.text), self.terms.get(name_key(part.base), ()))) == 1:
                    codes[term["cc"]] = part.uncertain
        for code, uncertain in regions.items():
            if code[:2] not in codes:
                codes[code[:2]] = uncertain
        if not regions:
            for part in deep:
                if codes and len(own := self.qualifier_region(part, codes, countries)) == 1:
                    regions.setdefault(next(iter(own)), part.uncertain)
        return codes, regions, deep

    @staticmethod
    def spellings(part):
        """Exact names to look up for one part, with the GeoNames codes its wording allows (None: any place)."""
        base = part.base
        if match := TYPE_BEFORE.fullmatch(base):
            kind, inner = match[1].casefold(), match[2]
        elif match := TYPE_AFTER.fullmatch(base):
            inner, kind = match[1], match[2].casefold()
        else:
            kind = inner = None
        if kind:
            prefix = {"township": "Township", "borough": "Borough", "district": "Distrito", "province": "Provincia",
                      "department": "Departamento", "municipality": "Municipio", "municipio": "Municipio"}.get(kind)
            names = [base, inner] if kind != "county" else [base]
            if prefix:
                names.append(f"{prefix} {'of' if prefix in {'Township', 'Borough'} else 'de'} {inner}")
            return names, AREA_CODES[kind]
        codes = next((c for pattern, c in NATURAL if pattern.search(base)), None)
        names = [base]
        if match := re.match(r"(St\.?|Saint) ", base):
            names += [prefix + base[match.end():] for prefix in ("St. ", "St ", "Saint ")]
        if base.casefold().endswith(" reservation"):
            names.append(base[:-12] + " Indian Reservation")
        return names, codes

    def lookups(self, raw, countries, by_code):
        raw = self.read_as.get(raw, raw)
        codes, _, deep = self.read(raw, countries)
        if raw in self.texts or len(codes) != 1:
            return []
        country = by_code[next(iter(codes))]
        found = []
        for part in deep:
            near = NEAR.fullmatch(part.base)
            for name in self.spellings(part)[0] + ([near[1] or near[2]] if near else []):
                found.append(Lookup(country, name))
        return found

    def term(self, part, cc, regions):
        for key in part.names:
            for term in self.terms.get(key, ()):
                region = term.get("region")
                if term["cc"] == cc and (not regions or not region or region in regions or term.get("any_region")):
                    return term
        return None

    def find(self, part, cc, regions, counties, places):
        """-> (Found or None, candidates) for one part inside the regions and counties named beside it."""
        names, codes = self.spellings(part)
        inside = {code[3:] for code in regions}
        hits = {gid: p for name in names for gid, p in places.get((cc, name_key(name)), {}).items()}
        hits = [p for p in hits.values() if not inside or p.admin1 in inside]
        if len(inside) > 1:
            return None, hits
        plain = {self.plain(name) for name in names}
        hits = [p for p in hits if self.plain(p.name) in plain] or hits  # an alternate name counts only without a namesake
        if counties:
            hits = [p for p in hits if (p.admin1, p.admin2) in counties or p.feature_code in {"ADM2", "ADM1"} or not p.admin2]
        if codes is None and NO_POINT.search(part.base):
            return None, hits
        towns = [p for p in hits if p.feature_class == "P" and p.feature_code not in TOWN_CODES_OUT]
        where = lambda ps: [(p.latitude, p.longitude) for p in ps]  # noqa: E731
        if codes is None or codes & {"PT", "BAY", "HLL"}:
            chosen = max(towns, key=lambda p: (p.feature_code.startswith("PPLA"), p.population, -int(p.id)), default=None)
            areas = [p for p in hits if p.feature_code in {"ADM2", "ADM3"}]
            if chosen and codes is not None and not chosen.population:
                chosen = None  # "Cape Nome": the cape, unless people live at the place of that name
            if chosen:
                capitals = [p for p in towns if p.feature_code in {"PPLA", "PPLC"}]
                if len(capitals) == 1 and not SAINT.match(part.base):
                    chosen, towns = capitals[0], capitals
                located = inside or chosen.population or chosen.feature_code.startswith("PPLA")
                if not self.same_name(part, chosen):
                    self.other_names.add((part.base, chosen.name, chosen.id))
                    return None, hits
                if spread(where(towns)) <= SAME_KM and spread(where([chosen, *areas])) <= 100 and located and (inside or cc != "US"):
                    region = f"{cc}.{chosen.admin1}"
                    return Found(part, 0, chosen.name, (chosen.latitude, chosen.longitude),
                                 f"GeoNames {chosen.id} ({chosen.feature_code})", region,
                                 chosen.admin2, self.former_name(part, chosen), level="settlement"), hits
                return None, hits
        allowed = codes or {"ADM2", "ADM3", *ISLANDS, "RESV", "PEN", "MTS", "CAPE", "PRK"}
        areas = [p for p in hits if p.feature_code in allowed]
        if not areas or spread(where(areas)) > (60 if any(p.feature_code.startswith("ADM") for p in areas) else SAME_KM):
            return None, hits
        order = ["ADM1", "ADM2", "ADM3"]
        chosen = min(areas, key=lambda p: (order.index(p.feature_code) if p.feature_code in order else 9, int(p.id)))
        if not self.same_name(part, chosen):
            self.other_names.add((part.base, chosen.name, chosen.id))
            return None, hits
        rank = 3 if chosen.feature_code in {"ADM1", "ADM2"} else 2 if chosen.feature_code in WIDE_CODES else 1
        natural = codes is not None and not chosen.feature_code.startswith("ADM")
        label = part.base if natural and cc not in {"US", "CA"} else self.area_label(part, chosen)
        return Found(part, rank, label, (chosen.latitude, chosen.longitude),
                     f"GeoNames {chosen.id} ({chosen.feature_code})", f"{cc}.{chosen.admin1}", chosen.admin2), hits

    def same_name(self, part, point):
        """GeoNames' own name holds the source's, or the pair is in the reviewed list: its alternate names are loose."""
        words = lambda text: {re.sub(r"^st$", "saint", w) for w in re.findall(r"\w+", self.plain(text).replace("'", ""))} - {  # noqa: E731
            "de", "del", "la", "el", "the", "of"}
        kinds = {"department", "province", "state", "district", "municipality", "county", "township", "reservation"}
        source, name = words(part.base), words(point.name)
        joined = lambda text: re.sub(r"\W", "", self.plain(text))  # noqa: E731
        return (source - kinds <= name or name <= source or joined(part.base) == joined(point.name)
                or any((key, point.id) in self.renamed for key in part.names))

    def former_name(self, part, point):
        return part.base if any(self.renamed.get((key, point.id)) for key in part.names) else None

    @staticmethod
    def plain(name):
        name = unicodedata.normalize("NFD", name.replace("’", "'"))
        return "".join(c for c in name if not unicodedata.combining(c)).casefold()

    @staticmethod
    def area_label(part, point):
        for pattern, word in ((r"Provincia de(?:l)? (.+)", "Province"), (r"Distrito de(?:l)? (.+)", "District"),
                              (r"Municipio de(?:l)? (.+)", "Municipality"), (r"Township of (.+)", "Township"),
                              (r"Departamento de(?:l)? (.+)", "Department")):
            if match := re.fullmatch(pattern, point.name):
                return f"{match[1]} {word}"
        if point.feature_code == "ADM3" and not TYPE_AFTER.fullmatch(point.name):
            return f"{point.name} District"
        return point.name

    def wide_region(self, raw):
        """A region over several countries that stands alone in the path ("Great Plains"), as a place of its own."""
        parts = self.parts(raw)
        region = self.wide_regions.get(name_key(parts[0].base)) if len(parts) == 1 else None
        if not region:
            return None
        return Placed("region or island", region["country"], region["label"] + "?" * parts[0].uncertain,
                      tuple(region["point"]), region["source"])

    def place(self, raw, countries, by_code, places):
        raw = self.read_as.get(raw, raw)
        if wide := self.wide_region(raw):
            return wide
        if raw in self.texts:
            text = self.texts[raw]
            if "unlocated" in text:
                return Placed("unresolved", issue=text["unlocated"])
            return Placed(text["level"], by_code[text["cc"]].label, text["label"], tuple(text["point"]),
                          text["source"], issue=text.get("issue"), region=text.get("region"))
        codes, regions, deep = self.read(raw, countries)
        if not codes:
            return Placed("unresolved", issue="no single present-day country in the source" if raw.strip() else "missing placeName")
        if len(codes) > 1:
            return Placed("unresolved", issue="multiple source countries")
        cc, country_doubt = next(iter(codes.items()))
        country = by_code[cc].label
        found, missed, held, former = [], [], (), None
        waiting, only, because = [], [], None
        for part in deep:
            term = self.term(part, cc, regions)
            if term is None:
                waiting.append(part)
                continue
            former = former or term.get("former_name")
            if term.get("wide") and regions:
                continue
            if "point" in term:
                level = term.get("level", "region or island")
                found.append(Found(part, term.get("rank", 0 if level == "settlement" else 1), term["label"], tuple(term["point"]),
                                   term["source"], term.get("region"), None, term.get("former_name"), level,
                                   term.get("reach_km")))
            elif term.get("region") and (not regions or term["region"] in regions or term.get("any_region")):
                regions[term["region"]] = part.uncertain or regions.get(term["region"], False)
                because = term.get("source")
        named = set(regions) or {f.region for f in found if f.region}
        counties = set()
        for part in waiting:
            if re.search(r" (?:county|parish|borough)$", part.base, re.I):
                area, _ = self.find(part, cc, named, set(), places)
                if area:
                    counties.add((area.region[3:], area.county))
                    if not named:
                        named = {area.region}
        for part in waiting:
            if len(regions) > 1:  # several states: a homonym could be in any of them
                missed.append(part.text)
                continue
            place, hits = self.find(part, cc, named, counties, places)
            if place:
                found.append(place)
                continue
            near = NEAR.fullmatch(part.base)
            if near:
                centre = near[1] or near[2]
                middle = Part(centre, centre, part.qualifier, part.uncertain)
                term = self.term(middle, cc, regions)
                if term and "point" in term:
                    inner = Found(middle, 1 if term.get("level") else term.get("rank", 1), term["label"], tuple(term["point"]),
                                  term["source"], term.get("region"))
                    if term.get("level"):
                        inner = replace(inner, rank=0)
                else:
                    inner, _ = self.find(middle, cc, named, counties, places)
                if inner:
                    label = inner.label if inner.rank else f"Near {inner.label}"
                    found.append(Found(part, max(1, inner.rank), label, inner.point, inner.source, inner.region, inner.county))
                    continue
            missed.append(part.text)
            towns = [p for p in hits if p.feature_class == "P" and p.feature_code != "PPLX"]
            populated = {p.admin1 for p in towns}
            sure = len(towns) > 1 or any(p.population for p in towns)  # a single hamlet may be a chance namesake
            if cc != "US" and sure and len(populated) == 1 and populated != {""} and not SAINT.match(part.base):
                only.append((next(iter(populated)), part.uncertain))
            held = held or tuple(sorted(hits, key=lambda p: (p.feature_class != "P", -p.population, p.id))[:8])
        if missed and sum(part.uncertain for part in deep) > 1:
            found = [f for f in found if not f.part.uncertain]  # several doubtful places, one unknown: none is chosen
        wide_doubt = country_doubt or (len(regions) == 1 and next(iter(regions.values())))
        several = None
        for rank in (0, 1, 2, 3):
            group = [f for f in found if f.rank == rank]
            if not group:
                continue
            if spread([f.point for f in group]) > {1: 25, 2: 60}.get(rank, SAME_KM):  # the order of the parts proves nothing
                several = "several places named: " + ", ".join(f.label for f in group)
                continue
            chosen = group[-1]
            wider = [f for f in found if f.rank > rank]
            far = [f for f in wider if km(f.point, chosen.point) > (f.reach or CONFLICT_KM[f.rank] * (4 if chosen.region in LARGE else 1))]
            if far:
                several = f"{chosen.label} does not lie in {far[0].label}"
                continue
            doubt = chosen.part.uncertain or wide_doubt or any(f.part.uncertain for f in wider)
            issue = several
            if rank and missed and not issue:
                issue = f"placed at a wider area; not found: {', '.join(missed)}"
            return Placed(chosen.level, country, chosen.label + ("?" if doubt else ""), chosen.point, chosen.source,
                          chosen.former_name, issue, held if issue else (), chosen.region)
        issue = several or (f"not found: {', '.join(missed)}" if missed else None)
        if not regions and issue:  # places without a usable point that all lie in one region
            inside = {f.region for f in found} | {f"{cc}.{admin1}" for admin1, _ in only}
            if len(inside) == 1 and (code := next(iter(inside))) in self.regions:
                regions[code] = any(f.part.uncertain for f in found) or any(doubt for _, doubt in only)
                because = "every place of that name in GeoNames lies there"
        if len(regions) == 1:
            code, _ = next(iter(regions.items()))
            region = self.regions[code]
            return Placed(region.get("level", "region or island"), country, region["label"] + ("?" if wide_doubt else ""),
                          tuple(region["point"]), "; ".join(x for x in (region["source"], because) if x), former,
                          f"placed at a wider area; {issue}" if issue else None, held, code)
        if len(regions) > 1 and not issue:
            issue = "several regions named: " + ", ".join(self.regions[code]["label"] for code in regions)
        point = self.country_points.get(country)
        return Placed("country", country, country + ("?" if country_doubt else ""), tuple(point) if point else None,
                      "exsitu country point" if point else None, former,
                      f"country level; {issue}" if issue else None, held)


def source_notes(row):
    notes, withheld = [], []
    for field in ("siteName", "locus"):
        value = row[field]
        if not value or not value.strip():
            continue
        if value.strip() in REVIEWED_NOTES or LOCUS_CODE.fullmatch(value.strip()):
            notes.append(f"{field}={value}")
        else:
            withheld.append(field)
    return notes, withheld


def year(text):
    return int(text) if re.fullmatch(r"-?\d{1,5}", (text or "").strip()) else None


def accession_year(credit):
    """The year a credit line ends with. "pre-1998" is no accession year."""
    match = re.search(r"(?<![\d-])(1[789]\d\d|20[012]\d)\W*$", credit or "")
    return int(match[1]) if match else None


def map_record(row, page, placed):
    notes, _ = source_notes(row)
    notes = [note for note in (placed.source, placed.issue, *notes) if note]
    start, end, date = year(row.get("earlyDate")), year(row.get("lateDate")), row.get("dateMade") or None
    image = page.get("image_url")
    lat, lon = placed.point or (None, None)
    return {
        **INSTITUTION,
        "object_id": stable_object_id(row["Record URL"]),
        # The source title (0.5 % of records), else Penn's own object name; for search and export.
        "title": (row.get("title") or "").replace("\\,", ",").strip()
                 or ", ".join(part.strip() for part in row["objectName"].split(",")) or None,
        "source_link": row["Record URL"],
        "inventory_number": row["identifier"],
        "place_name": row["placeName"] or None,
        "country_en": placed.country,
        "city_en": (placed.city or placed.label.rstrip("?")) if placed.level == "settlement" else None,
        "place_name_normalized": placed.label,
        "historical_name": placed.former_name,
        "latitude": lat,
        "longitude": lon,
        "acquisition_year": accession_year(row.get("creditLine")),
        "object_date": date,
        "time": [{"time_name": date, "time_start": start, "time_end": end}]
                if date and (start is not None or end is not None) else [],
        "geocoder_source": "penn",
        "geocoding_status": "ambiguous" if placed.issue else "ok",
        "geocoding_notes": "[penn] " + "; ".join([*notes, "desk review, not verified"]),
        "img_url": image,
        "image_rights": f'Object {row["identifier"]}. Courtesy of the Penn Museum. Non-commercial use: {RIGHTS}'
                        if image else None,
        "review_status": None,
    }


def reference(row):
    return {"source_link": row["Record URL"], "inventory_number": row["identifier"],
            "section": row["curatorialSection"]}


def review_reasons(row, page):
    reasons = set(page.get("review_reasons", []))
    text = " ".join(row.get(field) or "" for field in
                    ("objectName", "nativeName", "title", "description", "material", "locus"))
    if REMAINS.search(text):
        reasons.add("possible human remains")
    if NOTICE.search(text):
        reasons.add("possible sensitivity notice in CSV")
    return sorted(reasons)


# American section. Each kind has its own reason, so that one decision can release or keep it.
# The only reasons that hold a record back; every other reason is counted in the report.
MUSEUM_NOTICE = {"record sensitivity notice", "possible sensitivity notice in CSV"}
RESTRICTED_REASON = "NAGPRA, repatriation, loan or restriction"
RESTRICTED = re.compile(
    r"\b(?:nagpra|native american graves|repatriat\w+|deaccession\w*|loan(?:s|ed)?|restrict(?:ed|ions?)|"
    r"(?:un)?affiliated|returned to|transferred)\b", re.I)
AMERICAN_REASONS = {
    "possible human remains": re.compile(
        r"\b(?:skulls?|crani\w+|calvari\w+|mandibles?|scalp\w*|cremat\w+|"
        r"cremains|calcined|shrunken heads?|trophy heads?|"
        r"(?:human|infant|adult)\W+(?:\w+\W+){0,2}(?:remains|bones?|teeth|tooth|hair|skin|jaws?))\b", re.I),
    "mummy or skeleton (the remains, or an artifact found with them)": re.compile(
        r"\b(?:skelet\w+|mumm(?:y|ies|ified|ification))\b", re.I),
    "hair": re.compile(r"\bhairs?\b", re.I),
    "bone, animal not stated": re.compile(r"\bbones?\b|\b(?:teeth|tooth)\b", re.I),
    "funerary or burial": re.compile(
        r"\b(?:burials?|buried|graves?|graveyard|gravefield\w*|tombs?|cemet[ae]r\w+|mortuary|funer\w+|coffins?|urns?|"
        r"sepulch\w+|interments?|ossuar\w+|necropolis|charnel|embalm\w*)\b", re.I),
    "sacred or ceremonial": re.compile(
        r"\b(?:sacred|ceremon\w+|ritual\w*|religious|medicine|shaman\w*|kats?ina\w*|katsin|kachinas?|katcinas?|kivas?|"
        r"altars?(?! de sacr)|prayer\w*|pahos?|masks?|mask[eo]ttes?|amulets?|charms?|fetish\w*|ghost (?:dance|shirt)|"
        r"sun dance|peyote|totem\w*|offerings?|votive|ex-?votos?|idols?|zemis?|false face|sand ?painting|incense|"
        r"censers?|gods?|goddess\w*|deit(?:y|ies)|spirits?|sacrific\w+|tablitas?)\b", re.I),
    "possibly ceremonial (pipe, rattle, dance, drum, effigy, bundle, wampum)": re.compile(
        r"\b(?:pipes?|calumets?|rattles?|dance\w*|dancing|drums?|effig\w+|bundles?|wampum|potlatch\w*|regalia|coppers)\b", re.I),
    RESTRICTED_REASON: RESTRICTED,
}
ANIMAL = re.compile(
    r"\b(?:animal|bird|fish|mammal|whale\w*|walrus|seal|caribou|reindeer|deer|elk|moose|bear|bison|buffalo|dog|wolf|fox|"
    r"beaver|goose|swan|eagle|turkey|crane|duck|albatross|pelican|jaguar|puma|monkey|agouti|peccary|boar|pig|cow|ox|"
    r"cattle|sheep|goat|horse|rabbit|hare|turtle|tortoise|sting ?ray|shark\w*|snake|alligator|crocodile|caiman|llama|alpaca|"
    r"vicu[nñ]a|guanaco|antelope|porcupine|otter|marten|ivory|rodent|rat|raccoon|sea lion|manatee|tapir|sawfish)s?\b", re.I)
MOUND = re.compile(r"\bmounds?\b", re.I)
SENSITIVE_FIELDS = ("objectName", "nativeName", "title", "description", "material", "locus", "siteName", "placeName",
                    "period", "iconography", "iconographySubject")
NAME_WORD = re.compile(r"[^\W\d_]{4,}")
COMMON_CREDIT = set("""gift given purchased purchase received from various sources bequest exchange expedition estate through
museum museums university pennsylvania philadelphia american academy natural sciences collection collected memory indian mask
survey society children family mother woman house with walrus bear""".split())


class AmericanRules:
    """What is held, and which titles are not used, in the American section."""

    def __init__(self, table):
        self.makers = {name_key(value) for value in table["makers_to_review"]}
        self.europe = {name_key(value) for value in table["european_places"]}
        self.burial_sites = {name_key(value): why for value, why in table["burial_sites"].items()}
        self.titles = {name_key(value) for value in table["titles_not_used"]}

    def reasons(self, row, country):
        text = " | ".join(row.get(field) or "" for field in SENSITIVE_FIELDS)
        reasons = [reason for reason, pattern in AMERICAN_REASONS.items() if pattern.search(text)]
        if RESTRICTED_REASON not in reasons and RESTRICTED.search(row.get("creditLine") or ""):
            reasons.append(RESTRICTED_REASON)
        if "bone, animal not stated" in reasons and ANIMAL.search(text):
            reasons.remove("bone, animal not stated")
        if country in {"United States", "Canada"} and MOUND.search(text):
            reasons.append("mound, possibly a burial")
        for part in AmericanReview.parts(row["placeName"]):
            if any(key in self.burial_sites for key in part.names):
                reasons.append("burial site on the reviewed list")
        return reasons

    def maker(self, row):
        """The source's own value that attributes the artifact to settler or colonial makers, or to Europe."""
        for value in (row.get("culture") or "").split(","):
            if name_key(MARK.sub("", " ".join(UNCERTAIN_MARK.sub(" ", value).split()))) in self.makers:
                return {"field": "culture", "value": row["culture"]}
        parts = {key for part in AmericanReview.parts(row["placeName"]) for key in part.names}
        if parts & self.europe and not parts & {"siberia", "sakhalin"}:
            return {"field": "placeName", "value": row["placeName"]}
        return None

    def title_used(self, row):
        """False when the title may name a person: on the reviewed list, or a word of the maker or credit line is in it."""
        title = (row.get("title") or "").replace("\\,", ",").strip()
        if name_key(title) in self.titles:
            return False
        names = {w.casefold() for field in ("creator", "creditLine") for w in NAME_WORD.findall(row.get(field) or "")
                 if w[0].isupper()} - COMMON_CREDIT
        return not names & {w.casefold() for w in NAME_WORD.findall(title)}


def name_states(placed_by_value, regions):
    """Two far-apart places with one label in one country get their state or province: "Portland, Oregon"."""
    groups = defaultdict(list)
    for raw, placed in placed_by_value.items():
        if placed.region and placed.label and placed.level != "country":
            groups[placed.country, placed.label.rstrip("?")].append(raw)
    for (_, label), raws in groups.items():
        if len({placed_by_value[raw].region for raw in raws}) < 2 or spread({placed_by_value[raw].point for raw in raws}) <= 25:
            continue
        for raw in raws:
            placed = placed_by_value[raw]
            region = re.sub(r" \(State\)$", "", regions[placed.region]["label"])
            if region != label:
                placed_by_value[raw] = replace(placed, label=f"{label}, {region}" + "?" * placed.label.endswith("?"), city=label)


def map_sample(rows, urls, cache, gazetteer, group=AFRICAN_OCEANIAN, csv_only=False):
    american = group is AMERICAN
    countries, review_table = read_countries(gazetteer), AmericanReview() if american else Review()
    if american:
        review_table.add_countries(countries)
        rules = AmericanRules(review_table.table)
    by_code = countries_by_code(countries)
    values = {rows[url]["placeName"] for url in urls}
    places = exact_places(gazetteer, [x for raw in values for x in review_table.lookups(raw, countries, by_code)])
    placed_by_value = {raw: review_table.place(raw, countries, by_code, places) for raw in values}
    if american:
        name_states(placed_by_value, review_table.regions)
    makers, titles_not_used, held_reasons, withheld_notes = [], [], Counter(), 0
    counts, levels, mapped_levels, csv_fields, page_fields = (Counter() for _ in range(5))
    flagged, review, no_image, unavailable, examples, titled, records = [], [], [], [], [], [], []
    first_by_level, held = {}, 0
    for url in urls:
        row, page, placed = rows[url], cache.get(url, {}), placed_by_value[rows[url]["placeName"]]
        ref = reference(row)
        counts[row["curatorialSection"]] += 1
        csv_fields.update(field for field, value in row.items() if field and value)
        level, issue, candidates = placed.level, placed.issue, placed.candidates
        levels[level] += 1
        if page.get("status") == 200:
            counts["Record pages read"] += 1
            counts["Pages with object image URL"] += bool(page.get("image_found"))
            counts["Pages with image courtesy credit"] += bool(page.get("photo_credit_shown"))
            page_fields.update(field for field in page["page_fields"] if not re.search(r"\d", field))
        else:
            unavailable.append({**ref, "status": page.get("status")})
        reasons = review_reasons(row, page)
        if american:
            reasons = sorted({*reasons, *rules.reasons(row, placed.country)})
            held_reasons.update(reasons)
            if maker := rules.maker(row):
                makers.append({**ref, **maker, "also_held_for": reasons})
        if reasons:
            review.append({**ref, "reasons": reasons})
        if page.get("status") == 200 and not page.get("image_found"):
            no_image.append(ref)
        if MUSEUM_NOTICE & set(reasons):
            held += 1  # the museum's own notice; what Penn shows without one is mapped
            continue
        if american and maker:
            continue
        _, withheld = source_notes(row)
        if american and withheld:  # a locus note is common here; it is only counted
            withheld_notes, withheld = withheld_notes + 1, []
        if issue or withheld:
            flagged.append({
                **ref,
                "place_name": row["placeName"],
                "country_en": placed.country,
                "label": placed.label,
                "reason": issue,
                "source_notes_to_review": withheld,
                "candidates": [{"id": p.id, "name": p.name, "feature_code": p.feature_code,
                                "latitude": p.latitude, "longitude": p.longitude, "admin1": p.admin1}
                               for p in candidates],
            })
        if row["title"]:
            titled.append({**ref, "title": row["title"]})
        if american and row["title"].strip() and not rules.title_used(row):
            titles_not_used.append({**ref, "title": row["title"], "object_name_used": row["objectName"]})
            row = row | {"title": ""}
        if american and issue:  # the parts that were not found stay in the flagged list: some name a farm by its owner
            placed = replace(placed, issue=issue.split(":")[0])
        if page.get("status") == 200 or csv_only:
            mapped_levels[level] += 1
            mapped = map_record(row, page, placed)
            records.append(mapped)
            first_by_level.setdefault(level, mapped)
            if len(examples) < 10:
                examples.append(mapped)

    # Show each observed precision before filling in the rest of the ten examples.
    selected_examples = {row["source_link"]: row for row in [*first_by_level.values(), *examples]}
    examples = list(selected_examples.values())[:10]
    report = {
        "selected": len(urls),
        "counts": dict(counts),
        "place_levels": dict(levels),
        "mapped_place_levels": dict(mapped_levels),
        "mapped_with_image": sum(bool(record["img_url"]) for record in records),
        "records_without_image": len(no_image),
        "records_held_for_review": held,
        "records_mentioning_remains": len(review) - held,
        "unavailable_pages": len(unavailable),
        "flagged_records": len(flagged),
        "flag_reasons": dict(Counter(entry["reason"].split(":")[0] for entry in flagged if entry["reason"])),
        "csv_fields_found": dict(csv_fields),
        "record_page_fields_found": dict(page_fields),
        "mapped_examples": examples,
        "source_links_to_check": [row["source_link"] for row in examples],
    }
    files = {"flagged.json": flagged, "review.json": review, "no_image.json": no_image,
             "unavailable.json": unavailable, "titles_to_review.json": titled, "objects.json": records}
    if american:
        report |= {
            "csv_only": csv_only,
            "countries": dict(Counter(placed_by_value[rows[url]["placeName"]].country or "unlocated" for url in urls).most_common()),
            "review_reasons": dict(held_reasons.most_common()),
            "makers_to_review": len(makers),
            "makers_values": dict(Counter(entry["value"] for entry in makers).most_common()),
            "titles_not_used": len(titles_not_used),
            "source_notes_withheld": withheld_notes,
        }
        files |= {"makers_review.json": makers, "titles_not_used.json": titles_not_used}
    return report, {group.file(name): value for name, value in files.items()}


def write_json(path, value):
    scratch = path.with_suffix(path.suffix + ".tmp")
    scratch.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    scratch.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DATA)
    parser.add_argument("--csv", type=Path, help="Local Penn CSV (defaults to the copy in the data directory)")
    section_option = argparse.ArgumentParser(add_help=False)
    section_option.add_argument("--sections", choices=GROUPS, default=AFRICAN_OCEANIAN.name,
                                help="Curatorial sections (default: %(default)s)")
    commands = parser.add_subparsers(dest="command", required=True)
    enumerate_parser = commands.add_parser("enumerate", parents=[section_option], help="Count the phase 1 CSV rows")
    enumerate_parser.add_argument("--download", action="store_true", help="Download the CSV if absent")
    fetch_parser = commands.add_parser("fetch", parents=[section_option], help="Cache record-page fields for the random pilot")
    fetch_parser.add_argument("--all", action="store_true", help="Select all of phase 1 after pilot approval")
    map_parser = commands.add_parser("map", parents=[section_option], help="Report cached records and the first ten mapped examples")
    map_parser.add_argument("--all", action="store_true", help="Select all of phase 1 after pilot approval")
    map_parser.add_argument("--dry-run", action="store_true", help="Report only (default)")
    map_parser.add_argument("--write-reports", action="store_true", help="Save local review reports")
    map_parser.add_argument("--csv-only", action="store_true",
                            help="American section: map from the CSV alone, before any page is fetched (no images)")
    map_parser.add_argument("--gazetteer", type=Path, default=GAZETTEER)
    args = parser.parse_args()
    group = GROUPS[args.sections]
    american = group is AMERICAN
    if args.command == "map" and args.csv_only and not american:
        parser.error("--csv-only needs --sections american")
    args.data_dir.mkdir(parents=True, exist_ok=True)
    csv_path = args.csv or args.data_dir / CSV_NAME
    cache_path = args.data_dir / group.file("details.jsonl")

    try:
        # One lock for CSV download and fetch, so two runs cannot write one cache. penn.lock is taken for every
        # section, so that two sections never fetch at once from one data directory.
        with (args.data_dir / "penn.lock").open("a") as lock, \
                (args.data_dir / f"{group.prefix}.lock").open("a") as own:
            if args.command != "map":  # map only reads the cache, so it may run during a fetch
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                if american:
                    fcntl.flock(own, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if args.command == "enumerate" and args.download and not csv_path.exists():
                _, body = PennClient().get(CSV_URL)
                if BOT_CHECK.search(body[:16384]):
                    raise StopFetch(f"Bot check at {CSV_URL}")
                scratch = csv_path.with_suffix(".csv.tmp")
                scratch.write_text(body, encoding="utf-8", newline="")
                phase_rows(scratch)
                scratch.replace(csv_path)
            rows = phase_rows(csv_path, group.sections)
            if args.command == "enumerate":
                print(json.dumps(Counter(row["curatorialSection"] for row in rows.values()), indent=2))
                print(f"{len(rows):,} unique phase 1 pages" if not american else
                      f"{len(rows):,} unique pages, {len(selection(rows, True)):,} to fetch")
                return

            urls = selection(rows, args.all)
            if args.command == "fetch":
                fetch(urls, cache_path, {RESTRICTED_REASON: RESTRICTED} if american else None)
                return

            cache = read_cache(cache_path)
            report, files = map_sample(rows, urls, cache, args.gazetteer, group, args.csv_only)
            print(json.dumps(report, ensure_ascii=False, indent=2))
            if args.write_reports:
                name = group.report if args.all else group.file("pilot_report.json")
                for filename, value in {name: report, **files}.items():
                    write_json(args.data_dir / filename, value)
    except BlockingIOError:
        parser.exit(1, "Another Penn resolver is using this data directory.\n")
    except (StopFetch, OSError, ValueError) as exc:
        parser.exit(1, f"Penn resolver stopped: {exc}\n")


if __name__ == "__main__":
    main()

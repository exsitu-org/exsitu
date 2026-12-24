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


def parse_page(page):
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
    return {
        "image_url": parser.image,  # map holds back records with a museum notice
        "image_found": parser.image is not None,
        "page_fields": sorted(parser.labels - {""}),
        "photo_credit_shown": "courtesy of the penn museum" in text.casefold(),
        "review_reasons": reasons,
        "review_words": sorted(set(words)),
    }


def phase_rows(path):
    csv.field_size_limit(2**24)
    rows = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        missing = CSV_REQUIRED - set(reader.fieldnames or [])
        if missing:
            raise ValueError(f"CSV fields missing: {', '.join(sorted(missing))}")
        for row in reader:
            if row["curatorialSection"] not in SECTIONS:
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


def fetch(urls, path):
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
                entry = parse_page(body) if status == 200 else {}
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
            admin1 = fields[10].split(b"\t", 1)[0].decode("utf-8")
            point = GeoName(gid, fields[1].decode("utf-8"), float(fields[4]), float(fields[5]),
                            fields[6].decode("ascii"), fields[7].decode("ascii"), admin1)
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
        "city_en": placed.label.rstrip("?") if placed.level == "settlement" else None,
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


def map_sample(rows, urls, cache, gazetteer):
    countries, review_table = read_countries(gazetteer), Review()
    by_code = countries_by_code(countries)
    values = {rows[url]["placeName"] for url in urls}
    places = exact_places(gazetteer, [x for raw in values for x in review_table.lookups(raw, countries, by_code)])
    placed_by_value = {raw: review_table.place(raw, countries, by_code, places) for raw in values}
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
        if reasons:
            review.append({**ref, "reasons": reasons})
        if page.get("status") == 200 and not page.get("image_found"):
            no_image.append(ref)
        if set(reasons) - {"possible human remains"}:
            held += 1  # the museum's own notice; what Penn shows without one is mapped
            continue
        _, withheld = source_notes(row)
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
        if page.get("status") == 200:
            mapped_levels[level] += 1
            mapped = map_record(row, page, placed)
            records.append(mapped)
            first_by_level.setdefault(level, mapped)
            if len(examples) < 10:
                examples.append(mapped)

    # Show each observed precision before filling in the rest of the ten examples.
    selected_examples = {row["source_link"]: row for row in [*first_by_level.values(), *examples]}
    examples = list(selected_examples.values())[:10]
    return {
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
    }, {"penn_flagged.json": flagged, "penn_review.json": review,
        "penn_no_image.json": no_image, "penn_unavailable.json": unavailable, "penn_titles_to_review.json": titled,
        "penn_objects.json": records}


def write_json(path, value):
    scratch = path.with_suffix(path.suffix + ".tmp")
    scratch.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    scratch.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DATA)
    parser.add_argument("--csv", type=Path, help="Local Penn CSV (defaults to the copy in the data directory)")
    commands = parser.add_subparsers(dest="command", required=True)
    enumerate_parser = commands.add_parser("enumerate", help="Count the phase 1 CSV rows")
    enumerate_parser.add_argument("--download", action="store_true", help="Download the CSV if absent")
    fetch_parser = commands.add_parser("fetch", help="Cache record-page fields for the random pilot")
    fetch_parser.add_argument("--all", action="store_true", help="Select all of phase 1 after pilot approval")
    map_parser = commands.add_parser("map", help="Report cached records and the first ten mapped examples")
    map_parser.add_argument("--all", action="store_true", help="Select all of phase 1 after pilot approval")
    map_parser.add_argument("--dry-run", action="store_true", help="Report only (default)")
    map_parser.add_argument("--write-reports", action="store_true", help="Save local review reports")
    map_parser.add_argument("--gazetteer", type=Path, default=GAZETTEER)
    args = parser.parse_args()
    args.data_dir.mkdir(parents=True, exist_ok=True)
    csv_path = args.csv or args.data_dir / CSV_NAME
    cache_path = args.data_dir / "penn_details.jsonl"

    try:
        # One lock for CSV download and fetch, so two runs cannot write one cache.
        with (args.data_dir / "penn.lock").open("a") as lock:
            if args.command != "map":  # map only reads the cache, so it may run during a fetch
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if args.command == "enumerate" and args.download and not csv_path.exists():
                _, body = PennClient().get(CSV_URL)
                if BOT_CHECK.search(body[:16384]):
                    raise StopFetch(f"Bot check at {CSV_URL}")
                scratch = csv_path.with_suffix(".csv.tmp")
                scratch.write_text(body, encoding="utf-8", newline="")
                phase_rows(scratch)
                scratch.replace(csv_path)
            rows = phase_rows(csv_path)
            if args.command == "enumerate":
                print(json.dumps(Counter(row["curatorialSection"] for row in rows.values()), indent=2))
                print(f"{len(rows):,} unique phase 1 pages")
                return

            urls = selection(rows, args.all)
            if args.command == "fetch":
                fetch(urls, cache_path)
                return

            cache = read_cache(cache_path)
            report, files = map_sample(rows, urls, cache, args.gazetteer)
            print(json.dumps(report, ensure_ascii=False, indent=2))
            if args.write_reports:
                name = "penn_phase1_report.json" if args.all else "penn_pilot_report.json"
                for filename, value in {name: report, **files}.items():
                    write_json(args.data_dir / filename, value)
    except BlockingIOError:
        parser.exit(1, "Another Penn resolver is using this data directory.\n")
    except (StopFetch, OSError, ValueError) as exc:
        parser.exit(1, f"Penn resolver stopped: {exc}\n")


if __name__ == "__main__":
    main()

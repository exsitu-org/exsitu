#!/usr/bin/env python3
"""Resolve Cleveland Museum of Art records from its open access API, without a database."""

from __future__ import annotations

import argparse
import fcntl
import json
import math
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sources.scrape_wmw import stable_object_id

ETL = Path(__file__).resolve().parents[1]
DATA = ETL / "data" / "cma"
GAZETTEER = ETL / "data" / "gazetteer"
REVIEW = Path(__file__).with_name("place_review_cma.json")
API = "https://openaccess-api.clevelandart.org/api/artworks/"
USER_AGENT = "museum-index"
PAGE_SIZE = 100
RETRY_WAITS = (5, 15, 45, 120)
DEPARTMENTS = (
    "African Art", "Art of the Americas", "Chinese Art", "Islamic Art", "Japanese Art", "Korean Art",
    "Egyptian and Ancient Near Eastern Art", "Greek and Roman Art", "Indian and Southeast Asian Art", "Textiles",
    "Photography", "Contemporary Art",
)
FIELDS = (
    "accession_number", "title", "alternate_titles", "culture", "find_spot", "creation_date",
    "creation_date_earliest", "creation_date_latest", "department", "collection", "type", "technique",
    "description", "creators", "creditline", "accession_date", "share_license_status", "legal_status",
    "url", "images",
)
RECORD_URL = re.compile(r"https://(?:www\.)?clevelandart\.org/art/[\w.%-]+")
IMAGE_URL = re.compile(r"https://openaccess-cdn\.clevelandart\.org/\S+_web\.jpg")
BOT_CHECK = re.compile(r"/cdn-cgi/challenge-platform|cf-chl-|g-recaptcha|h-captcha|checking your browser|"
                       r"verify (?:that )?you are (?:a )?human|just a moment\.\.\.", re.I)


class StopFetch(Exception):
    """Stop the run and keep the pages already cached."""


class Retry(Exception):
    """A network error or 5xx: worth asking again after a wait."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Client:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.last_request = float("-inf")

    def get(self, url):
        """Read one API page. 403, 429, redirects and bot checks stop at once and are never retried."""
        for wait in (*RETRY_WAITS, None):
            try:
                return self.get_once(url)
            except Retry as exc:
                if wait is None:
                    raise StopFetch(str(exc)) from exc
                print(f"  {exc}; retry in {wait} s", flush=True)
                time.sleep(wait)

    def get_once(self, url):
        delay = 1.1 - (time.monotonic() - self.last_request)
        if delay > 0:
            time.sleep(delay)
        try:
            with self.opener.open(Request(url, headers={"User-Agent": USER_AGENT}), timeout=90) as response:
                challenged = response.headers.get("cf-mitigated")
                body = response.read().decode("utf-8", "replace")
        except HTTPError as exc:
            with exc:
                if exc.code >= 500 and not exc.headers.get("cf-mitigated"):
                    raise Retry(f"HTTP {exc.code} at {url}") from exc
                raise StopFetch(f"HTTP {exc.code} at {url}") from exc
        except (URLError, HTTPException, OSError) as exc:
            raise Retry(f"Request failed at {url}: {exc}") from exc
        finally:
            self.last_request = time.monotonic()
        if challenged or (not body.lstrip().startswith("{") and BOT_CHECK.search(body)):
            raise StopFetch(f"Bot check at {url}")
        try:
            return json.loads(body)
        except ValueError as exc:
            raise StopFetch(f"Not JSON at {url}") from exc


def page_url(department, skip, limit=PAGE_SIZE, cc0=True):
    # The API gives image links for CC0 records only; has_image would leave the others out.
    query = urlencode({"department": department, **({"has_image": 1} if cc0 else {}), "skip": skip, "limit": limit,
                       "fields": ",".join(FIELDS)})
    return f"{API}?{query}" + ("&cc0" if cc0 else "")


def read_cache(path, repair=False):
    """The cached API pages by (department, skip). A line cut off by a stopped run is dropped."""
    pages = {}
    if not path.exists():
        return pages
    with path.open("rb+" if repair else "rb") as stream:
        while line := stream.readline():
            if not line.endswith(b"\n"):
                if repair:
                    stream.seek(-len(line), 1)
                    stream.truncate()
                break
            page = json.loads(line)
            pages[(page["department"], page["skip"])] = page
    return pages


def trim(record):
    """The fields the mapping reads, with only the web image link."""
    kept = {field: record.get(field) for field in FIELDS if field != "images"}
    kept["creators"] = [{k: c.get(k) for k in ("description", "name_in_original_language", "role", "extent")}
                        for c in record.get("creators") or []]
    kept["image"] = (((record.get("images") or {}).get("web")) or {}).get("url")
    return kept


def fetch(path, departments=DEPARTMENTS):
    pages, client = read_cache(path, repair=True), Client()
    with path.open("a", encoding="utf-8") as stream:
        # The CC0 records first, then every record: those not CC0 are indexed without an image.
        for department, cc0 in [(d, True) for d in departments] + [(d, False) for d in departments]:
            name, skip, total = department if cc0 else f"{department} (all)", 0, None
            while total is None or skip < total:
                page = pages.get((name, skip))
                if page is None:
                    answer = client.get(page_url(department, skip, cc0=cc0))
                    page = {"department": name, "skip": skip, "total": answer["info"]["total"],
                            "records": [trim(record) for record in answer["data"]]}
                    if not page["records"] and skip < page["total"]:
                        raise StopFetch(f"Empty page for {name} at {skip}")
                    stream.write(json.dumps(page, ensure_ascii=False) + "\n")
                    stream.flush()
                total = page["total"]
                skip += PAGE_SIZE
            print(f"  {name}: {total:,}", flush=True)


# ---------------------------------------------------------------- reading the culture text

HEDGE = re.compile(r"\b(?:probably|possibly|perhaps|presumably|reportedly|likely|maybe|said to (?:be|have been)|"
                   r"most likely|uncertain|attributed to)\b|\?", re.I)
LEAD = re.compile(r"^(?:(?:and|either|made|found|excavated|minted|area|made for export|collected|from|in|at|on|the|"
                  r"near|along)\s+)+", re.I)
# Dates, styles, peoples and makers in the culture text: never looked up as places.
NOISE = re.compile(
    r"\b(?:dynast(?:y|ies)|periods?|reigns?|centur(?:y|ies)|styles?|phase|culture|civili[sz]ation|age|era|"
    r"types?|horizon|epoch|makers?|artists?|carvers?|weavers?|potters?|painters?|smiths?|goldsmiths?|silversmiths?|"
    r"blacksmiths?|ceramicists?|embroider\w*|peoples?|person|tribes?|tribal|guild|members?|workshops?|schools?|court|"
    r"mark|modern|unknown|unidentified|unassigned|ware|influenced?|forgery|pastiche|quarter|half|"
    r"kingdoms|cemetery|tomb|tombs|grave|excavations?|excavated)\b|-style\b|\d", re.I)
DIRECTION = re.compile(
    r"^(?:(?:north|south|east|west|central|upper|lower|middle|northern|southern|eastern|western|"
    r"north-?east(?:ern)?|north-?west(?:ern)?|south-?east(?:ern)?|south-?west(?:ern)?|coastal|"
    r"early|late|ancient|colonial|present-day|mughal|sultanate|seljuk|timurid|fatimid|ayyubid|ottoman)[\s-]+)+", re.I)
KINGDOM_OF = re.compile(r"^(?:former )?(?:rajput |pahari )?kingdom of (?!eswatini)", re.I)
# A modern artifact is in scope; one the museum calls a forgery without doubt was not made where it says.
FORGERY = re.compile(r"(?<!or )modern forgery(?! ?\(\?\))|\(forgery\)", re.I)
EXCAVATOR = re.compile(r", excavations of [^,]+(?:, \d{4}(?:[–-]\d+)?)?(?:, \"[^\"]+,\" no\. \d+)?")


def clean(text):
    text = unicodedata.normalize("NFC", text or "").replace("\u200b", "").replace("’", "'").replace("‘", "'")
    return " ".join(text.split())


def name_key(text):
    return clean(text).casefold()


@dataclass(frozen=True)
class Part:
    """One piece of the culture text; pieces joined by "or" or "/" share a group number."""
    text: str
    uncertain: bool = False
    group: int | None = None


def parts_of(raw):
    """Culture text → its pieces, dates in brackets dropped, "(?)" and "probably" as a mark."""
    text = clean(raw)
    text = re.sub(r"\((?:\?|most likely|probably|uncertain|possibly)\)", " ? ", text, flags=re.I)
    text = re.sub(r"\([^()]*\d[^()]*\)?", " ", text)
    text = re.sub(r"\((?:formerly|ancient|also known as|modern|old)\b[^()]*\)", " ", text, flags=re.I)
    text = re.sub(r"(?<=[a-z]{3})\. ", ", ", text)
    text = re.sub(r"[()\[\]]", ",", text)
    text = re.sub(r",\s*\?", " ?", text)
    pieces, group = [], 0
    for chunk in re.split(r"[,;:]", text):
        chunk = chunk.strip(" .\"")
        if not chunk:
            continue
        joined = re.match(r"(?:and/or|or)\s", chunk, re.I)
        options = [o for o in re.split(r"\s+(?:and/or|or)\s+|^(?:and/or|or)\s+|\s*/\s*", chunk, flags=re.I) if o.strip()]
        if joined and pieces:
            # "A, B, or C": what stands before the "or" is one of the options too.
            number = pieces[-1].group
            if number is None:
                group += 1
                number = group
                pieces[-1] = Part(pieces[-1].text, pieces[-1].uncertain, number)
        elif len(options) > 1:
            group += 1
            number = group
        else:
            number = None
        for option in options:
            uncertain = bool(HEDGE.search(option))
            name = LEAD.sub("", " ".join(HEDGE.sub(" ", option).split())).strip(" .-–\"")
            name = KINGDOM_OF.sub("", name)
            if name:
                pieces.append(Part(" ".join(name.split()), uncertain, number))
    return pieces


# ---------------------------------------------------------------- countries and GeoNames

# Names in the museum's text that differ from the map's and GeoNames' country names.
COUNTRY_ALIASES = {
    "Democratic Republic of Congo": "CD", "Republic of Congo": "CG", "Ivory Coast": "CI", "Kingdom of Eswatini": "SZ",
    "Persia": "IR", "Burma": "MM", "Siam": "TH", "Ceylon": "LK", "Mexican": "MX", "Chinese": "CN", "Italian": "IT",
    "Madagascar": "MG", "French Madagascar": "MG", "Malagasy Republic": "MG", "England": "GB", "Scotland": "GB",
    "Hawaii": "US", "United States": "US",
}
FORMER_COUNTRIES = {"Persia": "Persia", "Siam": "Siam"}  # Burma and Ceylon are colonial spellings: not shown
AMBIGUOUS_COUNTRIES = {"congo", "micronesia", "samoa islands", "georgia"}


@dataclass(frozen=True)
class Country:
    code: str
    label: str
    continent: str


def read_countries(gazetteer):
    """Lower-case name → Country, with the map's own country labels as the spelling."""
    path = ETL.parent / "frontend" / "public" / "country-labels.geojson"
    labels = {item["properties"]["id"]: item["properties"]
              for item in json.loads(path.read_text(encoding="utf-8"))["features"]}
    names, codes = {}, {}
    with (gazetteer / "countryInfo.txt").open(encoding="utf-8") as stream:
        for line in stream:
            if not line.strip() or line.startswith("#"):
                continue
            fields = line.rstrip("\r\n").split("\t")
            props = labels.get({"PS": "PSX", "XK": "KOS", "SS": "SDS"}.get(fields[0], fields[1]))
            if props is None:
                continue
            country = codes[fields[0]] = Country(fields[0], props["name"], fields[8])
            for alias in (fields[4], country.label, *props["keys"].split("|")):
                names.setdefault(name_key(alias), country)
    for alias, code in COUNTRY_ALIASES.items():
        names[name_key(alias)] = codes[code]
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
    wanted_by_country = defaultdict(set)
    for code, name in lookups:
        wanted_by_country[code].add(name_key(name))
    places = defaultdict(dict)
    if not wanted_by_country:
        return places
    with ZipFile(gazetteer / "allcountries" / "allCountries.zip") as archive, archive.open("allCountries.txt") as stream:
        for line in stream:
            fields = line.split(b"\t", 10)
            code = fields[8].decode("ascii")
            wanted = wanted_by_country.get(code)
            if not wanted:
                continue
            keys = {name_key(v.decode("utf-8")) for v in (*fields[1:3], *fields[3].split(b","))} & wanted
            if not keys:
                continue
            gid = fields[0].decode("ascii")
            point = GeoName(gid, fields[1].decode("utf-8"), float(fields[4]), float(fields[5]),
                            fields[6].decode("ascii"), fields[7].decode("ascii"),
                            fields[10].split(b"\t", 1)[0].decode("utf-8"))
            for key in keys:
                places[(code, key)][gid] = point
    return places


AREA_WORD = re.compile(r"\b(?:province|district|region|state|coast|river|valley|department|territory|area|"
                       r"mountains?|islands?|peninsula|plateau|governorate)$", re.I)
ISLANDS = {"ISL", "ISLS"}
REGIONS = {"ADM1": 0, "ADM2": 1, "RGN": 2, "PEN": 2, "VAL": 2, "PRVN": 2}
NOT_TOWNS = {"PPLH", "PPLQ", "PPLX", "PPLW"}


def area_name(name):
    """The bare name in "Jiangxi province" or "Western Rajasthan", or None where there is nothing to strip."""
    bare = DIRECTION.sub("", AREA_WORD.sub("", name).strip())
    return bare if bare and bare != name else None


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def pick(candidates, focus):
    """One place out of the GeoNames entries of one name, or None when it stays a choice.

    A name that is a first-level region somewhere in the country is never read as a village of
    that name elsewhere; only the country's capital or that region's own seat counts as the town."""
    towns = [p for p in candidates if p.feature_class == "P" and p.feature_code not in NOT_TOWNS]
    areas = [p for p in candidates if p.feature_code in REGIONS or p.feature_code in ISLANDS]
    if AREA_WORD.search(focus):
        towns = []
    seats = [p for p in towns if p.feature_code in {"PPLC", "PPLA"}]
    if len(seats) == 1:
        return "settlement", seats[0]
    first_level = [p for p in areas if p.feature_code == "ADM1"]
    if first_level:
        return ("region", first_level[0]) if len(first_level) == 1 else None
    usable = towns + areas
    if not usable or any(km((a.latitude, a.longitude), (b.latitude, b.longitude)) > 30 for a in usable for b in usable):
        return None
    if len(towns) == 1:
        return "settlement", towns[0]
    if towns:
        return None
    return "region", min(areas, key=lambda p: (REGIONS.get(p.feature_code, 1), int(p.id)))


# ---------------------------------------------------------------- the desk-review table

@dataclass(frozen=True)
class Placed:
    """Where a record goes on the map: level, label and point, with the reason it is flagged."""
    level: str  # settlement, region, country or unresolved
    country: Country | None = None
    label: str | None = None
    point: tuple[float, float] | None = None
    source: str | None = None
    former_name: str | None = None
    issue: str | None = None
    missed: tuple[str, ...] = ()
    candidates: tuple[GeoName, ...] = ()
    precise_place: str | None = None  # a site or building inside the town


class Review:
    """place_review_cma.json: names the exact lookup cannot place, or must not try to.

    terms: a place, with its present-day country and (unless it stands for the country) label and point.
    broad: areas of several present-day countries. not_places: peoples, styles, rulers.
    texts: whole source texts read by hand."""

    def __init__(self, path=REVIEW):
        data = json.loads(path.read_text(encoding="utf-8"))
        self.terms = {name_key(k): v for k, v in data["terms"].items()}
        self.broad = {name_key(k): v for k, v in data["broad"].items()}
        self.not_places = {name_key(k) for group in data["not_places"].values() for k in group}
        self.communities = {name_key(k): k for k in data["communities"]}
        self.texts = {clean(k): v for k, v in data["texts"].items()}
        self.country_points = data["country_points"]
        self.region_points = data["region_points"]
        self.photographs = data.get("photographs", {})
        self.europe = {name_key(k) for k in data["europe"]}

    def classify(self, part, countries):
        """(kind, value): country, term, broad, place (to look up) or None for text that is no place."""
        key = name_key(part.text)
        for name in (key, name_key(DIRECTION.sub("", part.text))):
            if name in countries:
                return "country", countries[name]
            if name in self.terms:
                return "term", self.terms[name]
            if name in self.broad:
                return "broad", self.broad[name]
        area = self.terms.get(name_key(area_name(part.text) or ""))  # "Henan province": the region, never a town
        if area and area.get("level") == "region":
            return "term", area
        if key in self.not_places or key in self.communities or NOISE.search(part.text) or not part.text[:1].isupper():
            return None, None
        return "place", part.text

    def read(self, raw, countries, by_code):
        """→ (Country or None, country uncertain, [(Part, kind, value)] from the most precise up, issue, wide label)."""
        read = [(part, *self.classify(part, countries)) for part in parts_of(raw)]
        sizes = Counter(part.group for part, _, _ in read)
        if any(kind == "broad" and part.group is not None and sizes[part.group] > 1 for part, kind, _ in read):
            return None, False, [], "alternative source places", None
        read = [item for item in read if item[1]]
        groups = defaultdict(list)
        for item in read:
            if item[0].group is not None:
                groups[item[0].group].append(item)
        codes, certain, alternatives = set(), set(), set()
        for part, kind, value in read:
            code = value.code if kind == "country" else value["cc"] if kind == "term" else None
            if code:
                codes.add(code)
                if not part.uncertain:
                    certain.add(code)
        alternatives.update(number for number, items in groups.items() if len(items) > 1)
        if not alternatives:  # "Mughal India, Lahore": the place is not in the country named, as it is today
            for _, kind, value in read:
                if kind == "term":
                    codes -= set(value.get("not_in", ()))
        wide = next((value for _, kind, value in reversed(read) if kind == "broad" and value), None)
        korea = any(kind == "broad" and value == "Korea" for _, kind, value in read)  # a country named before 1945
        if len(codes) > 1 or korea and codes - {"KP", "KR"}:
            return None, False, [], "several present-day countries", None
        if not codes:
            unread = tuple(part.text for part, kind, _ in read if kind == "place")
            return None, False, [], "no country in the source" if read else "no place in the source", (wide, unread)
        code = codes.pop()
        kept = [(p, k, v) for p, k, v in reversed(read) if k in {"term", "place"} and p.group not in alternatives]
        return by_code[code], code not in certain, kept, \
            "alternative places in one country" if alternatives else None, None

    def lookups(self, raw, countries, by_code):
        if clean(raw) in self.texts:
            return []
        country, _, parts, _, _ = self.read(raw, countries, by_code)
        names = [part.text for part, kind, _ in parts if kind == "place"]
        names += [area_name(name) for name in names if area_name(name)]
        return [(country.code, name) for name in names if name] if country else []

    def place(self, raw, countries, by_code, places):
        if (text := self.texts.get(clean(raw))) is not None:
            if "unlocated" in text:
                return Placed("unresolved", issue=text["unlocated"])
            country = by_code[text["cc"]]
            point = text["point"] or self.country_points.get(country.label)
            return Placed(text["level"], country, text["label"], tuple(point), text["source"],
                          text.get("former_name"), precise_place=text.get("precise_place"))
        country, doubtful, parts, note, rest = self.read(raw, countries, by_code)
        if country is None:
            wide, unread = rest or (None, ())
            return Placed("unresolved", label=wide, issue=note, missed=unread)
        missed, held, former, area = [], (), None, None  # area: the most precise region, kept while a town may follow
        for index, (part, kind, value) in enumerate(parts):
            mark = "?" if part.uncertain or doubtful else ""
            issue = f"placed at a wider area; not found: {', '.join(missed)}" if missed else note
            if kind == "term":
                if "point" not in value:  # stands for the country, or lies in it without a point of its own
                    former = former or value.get("former_name")
                    if value.get("note"):
                        missed.append(part.text)
                    continue
                where = Country(country.code, value["country"], country.continent) if "country" in value else country
                found = Placed(value["level"], where, value["label"] + mark, tuple(value["point"]), value["source"],
                              value.get("former_name"), issue, tuple(missed), held, value.get("precise_place"))
                if found.level == "settlement":
                    return found
                area = area or found
                continue
            hits = list(places.get((country.code, name_key(value)), {}).values())
            if not hits and area_name(value):  # "Jiangxi province": the region Jiangxi, never a village
                bare = places.get((country.code, name_key(area_name(value))), {}).values()
                hits = [p for p in bare if p.feature_code in REGIONS or p.feature_code in ISLANDS]
            for above, above_kind, above_value in parts[index + 1:]:
                if above_kind == "term" and "radius_km" in above_value:
                    hits = [p for p in hits
                            if km((p.latitude, p.longitude), above_value["point"]) <= above_value["radius_km"]]
                elif above_kind == "place":
                    inside = {p.admin1 for p in places.get((country.code, name_key(above.text)), {}).values()
                              if p.feature_code == "ADM1" and p.admin1}
                    if len(inside) == 1:
                        hits = [p for p in hits if p.admin1 in inside]
            chosen = pick(hits, value)
            if chosen:
                level, point = chosen
                spot, source = (point.latitude, point.longitude), f"GeoNames {point.id} ({point.feature_code})"
                known = self.region_points.get(f"{country.label}|{point.name}") if level == "region" else None
                if known:
                    spot, source = tuple(known), source + ", at the point existing records use"
                found = Placed(level, country, point.name + mark, spot, source, None, issue, tuple(missed), held)
                if level == "settlement":
                    return found
                area = area or found
                continue
            missed.append(part.text)
            held = held or tuple(sorted(hits, key=lambda p: int(p.id))[:8])
        if area:
            return area
        issue = f"country level; not found: {', '.join(missed)}" if missed else note
        for part in parts_of(raw):
            former = former or FORMER_COUNTRIES.get(part.text)
        point = self.country_points.get(country.label)
        return Placed("country", country, country.label + ("?" if doubtful else ""), tuple(point) if point else None,
                      "exsitu country point" if point else None, former, issue, tuple(missed), held)


# ---------------------------------------------------------------- scope, holds and the mapped record

CLASSICAL = {"GR - Greek", "GR - Roman", "GR - Etruscan", "GR - South Italy", "GR - Cypriot"}
ISLAMIC_SPAIN = re.compile(r"\b(?:Islamic period|Hispano-Islamic|Nasrid|Spanish Umayyad|Mudejar)\b")
MINOAN = re.compile(r"\b(?:Minoan|Mycenaean|Cycladic|Helladic)\b")
NOT_EUROPE = {"CY"}  # Western Asia in UN usage, though GeoNames files it under Europe
PERSON = re.compile(r"\b(?:excavations of(?! the egypt)|excavated by|farm of|said by|collection of|gift of|"
                    r"said to .{0,20}by|lady (?=[A-Z])|sir (?=[A-Z])|dr\. )", re.I)
TITLE_NAME = re.compile(r"\b(?:attributed to|[\w-]+ collection\b(?=$|[).,;])|signed by|collection of|collected by|presented (?:to|by)|gift of|"
                        r"formerly|workshop of|circle of|follower of|school of|in the style of|made by|painted by)\b", re.I)
# "Landscape after Ni Zan", "Album of Paintings by the Venerable Zeshin"; not "by a Stream" or "Poem by Wang Wei".
TITLE_BY = re.compile(r"(?<![Pp]oem )(?<![Pp]oems )\b(?:[Bb]y|[Aa]fter|[Ss]tyles? of|[Mm]anner of) \[?(?:the Venerable |Master )?"
                      r"(?!(?:Ancient|Old|Various|Snow|Rain|Bath|Pines?|Trees?|Fence|Water|Boat|Streams?|Snowy|Angel|"
                      r"Imperial|One Hundred|Seven|Moonlight|Night|Famous|Lamplight|Candlelight)\b)[A-ZŌ][\w’'-]+")
# Scenes and anthologies, not makers: "Attended by Manjushri", "A Collection of Japanese Poems".
TITLE_PLAIN = re.compile(r"\b(?:supported|attended|surrounded|flanked|entertained|visited|worshipped|captured|standing|entwined|"
                         r"followed|carried) by\b|\bafter (?:hearing|siege|the|his)\b|"
                         r"\bcollection of (?:japanese|modern|beautiful|calligraphy)\b", re.I)

INSTITUTION = {
    "institution_name": "The Cleveland Museum of Art",
    "institution_place": "Cleveland, United States",
    "institution_latitude": 41.5089,
    "institution_longitude": -81.6117,
    "institution_city_en": "Cleveland",
    "institution_country_en": "United States",
}
CREDIT = "http://creativecommons.org/publicdomain/zero/1.0/"  # CC0, read by the site as the licence


def culture_text(record):
    return "; ".join(clean(c) for c in record.get("culture") or [] if clean(c))


def creator_names(record):
    """Names of makers in the record, for checking other fields only; they are never mapped."""
    names = set()
    for creator in record.get("creators") or []:
        name = re.split(r"[(,]", clean(creator.get("description")))[0].strip()
        if len(name) > 3 and not re.search(r"\b(?:unknown|unidentified|maker|artist|embroiderer|people|weaver|workshop)\b", name, re.I):
            names.add(name)
    return names


def donor_names(record):
    credit = clean(record.get("creditline"))
    return {w for w in re.findall(r"[A-Z][a-zé\-]{3,}(?: [A-Z][\w.\-]*)+", credit)
            if not re.search(r"Fund|Museum|Cleveland|Gift|Purchase|Bequest|Collection|Society|Trust", w)}


def names_in(text, names):
    folded = f" {clean(text).casefold()} "
    return any(re.search(rf"\b{re.escape(name.casefold())}\b", folded) for name in names)


def title_may_name_someone(record):
    title = TITLE_PLAIN.sub(" ", clean(record.get("title")))
    return bool(TITLE_NAME.search(title) or TITLE_BY.search(title)) or names_in(title, creator_names(record)) or \
        names_in(title, donor_names(record))


def scope(record, raw, review, countries):
    """→ (reason to leave the record for review or None, the quoted attribution or None)."""
    codes, quote, europe = set(), None, False
    by_label = {c.code: c for c in countries.values()}
    for part in parts_of(raw):
        kind, value = review.classify(part, countries)
        code = value.code if kind == "country" else value["cc"] if kind == "term" else None
        if code:
            codes.add(code)
        europe |= name_key(part.text) in review.europe
        if name_key(part.text) in review.communities:
            quote = quote or part.text
    if (text := review.texts.get(clean(raw))) and "cc" in text:
        codes.add(text["cc"])
    europe |= bool(text and text.get("european"))
    europe |= any(by_label[c].continent == "EU" and c not in NOT_EUROPE and not (
        c == "RU" and "siberia" in raw.casefold()) for c in codes)
    classical = record["department"] == "Greek and Roman Art" and (
        record.get("collection") in CLASSICAL or MINOAN.search(f'{culture_text(record)} {record.get("title")}'))
    # The museum's own attribution to al-Andalus or the Caucasus, or to makers of the Great Lakes "or Europe".
    islamic = record["department"] == "Islamic Art" or record.get("collection") == "T - Islamic"
    andalus = ISLAMIC_SPAIN.search(raw) or islamic and re.search(r"\bSpain\b", raw)
    caucasus = re.search(r"\bDagh?estan\b", raw) or \
        record.get("collection") == "Near Eastern Art" and re.search(r"Caucasus|Thracian", raw)
    if europe and not (classical or andalus or caucasus or "Woodlands" in raw):
        return "European origin without an Indigenous or diaspora attribution", None
    if not quote and "Polynesia" in raw:
        quote = "Polynesia"
    # The museum files these under its Native North America collection; "New Mexico" alone is Hispanic santos.
    if not quote and record.get("collection") == "AA - Native North America" and clean(raw) != "New Mexico":
        quote = "collection: Native North America"
    if "hispanic" in raw.casefold():  # filed under Native North America, but settlers' work
        quote = None
    american = codes & {"US", "CA"} or not codes and record.get("collection") == "AA - Native North America"
    if american and not quote:
        return "United States or Canada without a named Indigenous or diaspora community", None
    if not codes and not quote and not (andalus or caucasus) and record["department"] in {"Textiles", "Photography", "Contemporary Art"} and not text and \
            record.get("collection") not in {"T - Islamic", "T - Pre-Columbian"} and not any(review.classify(p, countries)[0] == "broad" for p in parts_of(raw)):
        return "textile, photograph or contemporary artwork whose record does not say whether it is European", None
    return None, quote if american else None


def photographed(view, by_code):
    """The place a photograph's title names; its culture gives only the photographer's country."""
    country = Country("IN", "Kashmir", "AS") if view["cc"] == "XK" else by_code[view["cc"]] if view["cc"] else None
    return Placed(view["level"], country, view["label"], tuple(view["point"]), view["source"],
                  precise_place=view.get("precise_place"))


def names_person(text, record):
    return bool(PERSON.search(text)) or names_in(text, creator_names(record)) or names_in(text, donor_names(record))


def hold_reasons(record, raw):
    """Why a record in scope is kept back for a person to look at."""
    reasons = []
    if names_person(raw, record):
        reasons.append("person named in the place text")
    if FORGERY.search(culture_text(record)) or record.get("type") == "Forgery" and "modern, 20th" not in raw:
        reasons.append("described as a forgery")
    return reasons


def map_record(record, raw, placed, quote, view=None):
    date = clean(record.get("creation_date")) or None
    start, end = record.get("creation_date_earliest"), record.get("creation_date_latest")
    if date and (re.search(r"\b(?:copied|painted|illuminat\w+|carved|printed) by\b", date, re.I) or names_in(date, creator_names(record))):
        date = f"{start}–{end}" if start and end and start != end else str(start or end or "") or None  # names a maker
    year = (record.get("accession_date") or "")[:4]
    found = bool(raw) and raw == clean(record.get("find_spot"))
    lat, lon = placed.point or (None, None)
    notes = [placed.source, placed.issue, f'museum\'s attribution: "{quote}"' if quote else None,
             "find spot" if found else None,
             "the photographed place, from the title" + (f' of the album ({view["album"]})' if view.get("album") else "")
             if view else None]
    return {
        **INSTITUTION,
        "object_id": stable_object_id(record["url"]),
        # Titles that may name a maker or former owner are listed for review; the artifact type stands in.
        "title": (not title_may_name_someone(record) and clean(record.get("title"))) or record.get("type"),
        "source_link": record["url"],
        "inventory_number": record["accession_number"],
        "place_name": raw or None,
        "origin_event_type_en": ("Found" if found else "Attributed place") if raw else None,
        "origin_is_findspot": found if raw else None,
        "country_en": placed.country.label if placed.country else None,
        "city_en": placed.label.rstrip("?") if placed.level == "settlement" else None,
        "place_name_normalized": placed.label,
        "historical_name": placed.former_name,
        "precise_place": placed.precise_place,
        "latitude": lat,
        "longitude": lon,
        "object_date": date,
        "time": [{"time_name": date, "time_start": start, "time_end": end}]
                if date and (start is not None or end is not None) else [],
        # The year only, and only where the accession number gives the same one.
        "acquisition_year": int(year) if year.isdigit() and record["accession_number"].startswith(year + ".") else None,
        "geocoder_source": "cma",
        "geocoding_status": "ambiguous" if placed.issue else "ok",
        "geocoding_notes": "[cma] " + "; ".join([*filter(None, notes), "desk review, not verified"]),
        "img_url": record["image"],
        "image_rights": CREDIT if record["image"] else None,
        "review_status": None,
    }


def origin_text(record, review, countries, by_code):
    """The find spot where the record has one that can be read, else the culture text."""
    spot = clean(record.get("find_spot"))
    if spot and not names_person(spot, record) and (spot in review.texts or review.read(spot, countries, by_code)[0]):
        return spot
    return EXCAVATOR.sub("", culture_text(record))  # the place without the excavator's name


def map_all(pages, gazetteer, review=None):
    review, countries = review or Review(), read_countries(gazetteer)
    by_code = {country.code: country for country in countries.values()}
    records, left = {}, Counter()
    for page in pages.values():
        for record in page["records"]:
            if record["share_license_status"] != "CC0":
                record = {**record, "image": None}  # an inventory-number card; the image stays with the museum
            elif not IMAGE_URL.fullmatch(record.get("image") or ""):
                record = {**record, "image": None}
            if not RECORD_URL.fullmatch(record.get("url") or ""):
                left["unexpected page address"] += 1
            else:
                records.setdefault(record["accession_number"], record)
    raws = {number: origin_text(record, review, countries, by_code) for number, record in records.items()}
    photographs = {number: view for number, view in review.photographs.items() if number in records}
    raws |= {number: view["quote"] for number, view in photographs.items()}
    values = {raw for number, raw in raws.items() if number not in photographs}
    places = exact_places(gazetteer, {x for raw in values for x in review.lookups(raw, countries, by_code)})
    placed = {raw: review.place(raw, countries, by_code, places) for raw in values}

    mapped, held, titles, flagged = [], [], [], []
    levels, unresolved = Counter(), Counter()
    for number, record in records.items():
        raw, view = raws[number], photographs.get(number)
        spot = photographed(view, by_code) if view else placed[raw]
        ref = {"source_link": record["url"], "inventory_number": number, "department": record["department"]}
        outside, quote = (None, None) if view else scope(record, raw, review, countries)
        reasons = [outside] if outside else hold_reasons(record, raw)
        if not outside and spot.country and spot.country.code == "IL":
            reasons.append("Israel: check the point against UN usage")
        if reasons:
            # The place is kept beside the reasons, without the source text that may hold a name.
            held.append({**ref, "reasons": reasons, "level": spot.level, "label": spot.label,
                         "country_en": spot.country.label if spot.country else None, "point": spot.point})
            continue
        mapped.append(map_record(record, raw, spot, quote, view))
        levels[spot.level] += 1
        unresolved.update(spot.missed or ([raw or None] if spot.level == "unresolved" else []))
        if title_may_name_someone(record):
            titles.append(ref)
        if spot.issue:
            flagged.append({**ref, "place_name": raw, "label": spot.label, "reason": spot.issue,
                            "not_found": list(spot.missed),
                            "candidates": [vars(p) for p in spot.candidates]})
    link_department = {record["url"]: record["department"] for record in records.values()}
    report = {
        "records": len(records), "left_out": dict(left), "mapped": len(mapped),
        "mapped_with_image": sum(bool(r["img_url"]) for r in mapped), "held": len(held),
        "mapped_by_department": dict(Counter(link_department[r["source_link"]] for r in mapped).most_common()),
        "mapped_by_country": dict(Counter(r["country_en"] or "(none)" for r in mapped).most_common()),
        "mapped_by_level": dict(levels),
        "held_by_reason": dict(Counter(reason for h in held for reason in h["reasons"]).most_common()),
        "titles_to_review": len(titles), "flagged": len(flagged),
        "flags": dict(Counter(f["reason"].split(":")[0] for f in flagged).most_common()),
        "unresolved_places": dict(unresolved.most_common(200)),
    }
    return report, {"cma_objects.json": mapped, "cma_review.json": held,
                    "cma_titles_to_review.json": titles, "cma_flagged.json": flagged}


def write_json(path, value):
    scratch = path.with_suffix(path.suffix + ".tmp")
    scratch.write_text(json.dumps(value, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    scratch.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DATA)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("fetch", help="Cache the API pages (resumable)")
    map_parser = commands.add_parser("map", help="Counts only; --write saves the mapped records and review files")
    map_parser.add_argument("--write", action="store_true")
    map_parser.add_argument("--gazetteer", type=Path, default=GAZETTEER)
    args = parser.parse_args()
    args.data_dir.mkdir(parents=True, exist_ok=True)
    cache = args.data_dir / "cma_pages.jsonl"
    try:
        if args.command == "fetch":
            with (args.data_dir / "cma.lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                fetch(cache)
            return
        report, files = map_all(read_cache(cache), args.gazetteer)
        print(json.dumps(report, ensure_ascii=False, indent=1))
        if args.write:
            for name, value in {"cma_report.json": report, **files}.items():
                write_json(args.data_dir / name, value)
    except BlockingIOError:
        parser.exit(1, "Another run is using this data directory.\n")
    except (StopFetch, OSError, ValueError) as exc:
        parser.exit(1, f"CMA resolver stopped: {exc}\n")


if __name__ == "__main__":
    main()

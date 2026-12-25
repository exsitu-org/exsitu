#!/usr/bin/env python3
"""Resolve Smithsonian Open Access records with CC0 images, without a database.

Units: Cooper Hewitt (chndm), National Museum of Asian Art (fsg) and National Museum of African
American History and Culture (nmaahc), from the bulk metadata on AWS. See etl/README.md.
"""

from __future__ import annotations

import argparse
import html
import json
import math
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zipfile import ZipFile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sources.scrape_si import CC0_URI, acquisition_year, image_url, parse_years
from sources.scrape_wmw import stable_object_id

ETL = Path(__file__).resolve().parents[1]
DATA = ETL / "data" / "smithsonian"
GAZETTEER = ETL / "data" / "gazetteer"
REVIEW = Path(__file__).with_name("place_review_smithsonian.json")
BUCKET_URL = "https://smithsonian-open-access.s3-us-west-2.amazonaws.com/metadata/edan"
CLIENT = "open-access-metadata-reader/1.0"
SHARDS = [f"{i:02x}" for i in range(256)]
UNITS = {
    "chndm": ("Cooper Hewitt, Smithsonian Design Museum", "New York", "Accession Number"),
    "fsg": ("National Museum of Asian Art", "Washington, D.C.", "Accession Number"),
    "nmaahc": ("National Museum of African American History and Culture", "Washington, D.C.", "Object number"),
}

# Place labels that state where an artifact was made or found, "possibly" and "probably" removed.
# Every other label (used, depicted, published, collected, designed, no role) goes to review.
ORIGIN_ROLES = {
    "chndm": {"made in", "manufactured in", "produced in"},
    "fsg": {"origin"},
    "nmaahc": {"place made", "place printed", "place captured"},  # "captured": where a photograph was taken
}
HEDGE = re.compile(r"\b(?:probably|possibly|perhaps|purportedly|reportedly|likely|attributed to|uncertain)\b|\?", re.I)
HEDGE_PHRASE = re.compile(
    r"\(?\b(?:probably|possibly|perhaps|purportedly|reportedly|likely|attributed to|uncertain)\b"
    r"(?:\s+(?:found|excavated)\s+at|\s+from)?\)?|\?", re.I)
# Notes on the buyer or the part of an artifact, not on the place: "China (for export)", "China (vase)".
SIDE_NOTE = re.compile(
    r",?\s*\(?\b(?:made )?for (?:the )?(?:[A-Z]\w+ )?(?:export|market)\b\)?|"
    r"\((?:vase|mounts?|handles?|blades?|frame|textile|fabric|embroidery|porcelain|[Kk]angxi|Roman Period)\)|"
    r"^(?:handle|blade|vase|mounts?):\s*", re.I)
NEAR = re.compile(r"^near\s+", re.I)
CHOICE = re.compile(r"\s+(?:or|and|and/or|to)\s+|\s*/\s*|\s+-\s+", re.I)
# "Rajasthan state": the text names an area, so a village of that name is never taken for it.
AREA_WORD = re.compile(
    r"\s+(?:province|prefecture|state|district|region|county|parish|department|governorate|island|islands|"
    r"mountains|river|valley|coast|peninsula)$", re.I)
REMAINS = re.compile(
    r"\b(?:human (?:remains|bones?|teeth|tooth|hair|skin|skulls?)|skeletal remains|skulls?|crani(?:a|um)|"
    r"mumm(?:y|ies|ified)|shrunken heads?|reliquar(?:y|ies)|made (?:of|from|with) hair|hairwork)\b", re.I)
NOTICE = re.compile(
    r"\b(?:culturally sensitive|content warning|sensitive content|NAGPRA|image withheld|"
    r"sacred (?:object|item|material)s?|funerary object|burial goods|"
    r"traditional knowledge label|not on view (?:for|due to) cultural)\b", re.I)


TERRITORIAL = "needs existing territorial review"


class StopFetch(Exception):
    """Stop the run and keep the files already read."""


def get(url, last=[float("-inf")]):
    """At most one request per second. 403 and 429 stop at once; network errors and 5xx are retried."""
    for wait in (5, 15, 45, None):
        time.sleep(max(0.0, last[0] + 1.0 - time.monotonic()))
        last[0] = time.monotonic()
        try:
            with urlopen(Request(url, headers={"User-Agent": CLIENT}), timeout=120) as response:
                return response.read()
        except HTTPError as exc:
            if exc.code < 500 or wait is None:
                raise StopFetch(f"HTTP {exc.code} at {url}") from exc
        except (URLError, OSError) as exc:
            if wait is None:
                raise StopFetch(f"{exc} at {url}") from exc
        time.sleep(wait)


def fetch(data_dir, units):
    for unit in units:
        folder = data_dir / unit
        folder.mkdir(parents=True, exist_ok=True)
        missing = [s for s in SHARDS if not (folder / f"{s}.txt").exists()]
        print(f"{unit}: {len(SHARDS) - len(missing)} files cached, {len(missing)} to read", flush=True)
        for shard in missing:
            scratch = folder / f"{shard}.part"
            scratch.write_bytes(get(f"{BUCKET_URL}/{unit}/{shard}.txt"))
            scratch.replace(folder / f"{shard}.txt")


def read_unit(data_dir, unit):
    """Artifact records of one unit; archival finding aids (type ead_*) are left out."""
    for shard in SHARDS:
        with (data_dir / unit / f"{shard}.txt").open(encoding="utf-8") as stream:
            for line in stream:
                record = json.loads(line)
                if record.get("type") == "edanmdm":
                    yield record


# ------------------------------------------------------------------ GeoNames, as in scrape_penn.py

FORMER_COUNTRIES = {"Persia": "IR", "Burma": "MM", "Ceylon": "LK", "Siam": "TH"}
COUNTRY_ALIASES = {"USA": "US", "U.S.": "US", "U.S.A.": "US", "England": "GB", "Scotland": "GB", "Wales": "GB",
                   "Great Britain": "GB", "Northern Ireland": "GB", "Holland": "NL", "The Netherlands": "NL",
                   "Türkiye": "TR"}
# Territories the map draws no country label for, spelled as existing records do.
NO_MAP_LABEL = {"GP": "Guadeloupe", "MQ": "Martinique", "GF": "French Guiana", "RE": "Reunion"}
# Places with their own label that a record also files under a wider country ("Hong Kong, China").
WITHIN = {"HK": "CN", "MO": "CN", "TW": "CN", "PR": "US", "VI": "US", "GU": "US", "GL": "DK"}
ISLANDS = {"ISL", "ISLS", "ISLET", "ATOL"}


def name_key(text):
    return unicodedata.normalize("NFC", text.replace("’", "'").strip()).casefold()


@dataclass(frozen=True)
class Country:
    code: str
    label: str
    continent: str

    @property
    def home(self):
        """Europe, the United States and Canada: in scope only by the museum's own attribution."""
        return self.continent == "EU" or self.code in {"US", "CA"}


@dataclass(frozen=True)
class GeoName:
    id: str
    name: str
    latitude: float
    longitude: float
    feature_class: str
    feature_code: str
    admin1: str = ""
    population: int = 0
    main_name: bool = True                       # the text is GeoNames' own name, not an alternate one


def read_countries(gazetteer):
    """Country names, with the label the map uses, by name key."""
    map_path = ETL.parent / "frontend" / "public" / "country-labels.geojson"
    labels = {item["properties"]["id"]: item["properties"]
              for item in json.loads(map_path.read_text(encoding="utf-8"))["features"]}
    codes, names = {}, {}
    with (gazetteer / "countryInfo.txt").open(encoding="utf-8") as stream:
        for line in stream:
            if not line.strip() or line.startswith("#"):
                continue
            fields = line.rstrip("\r\n").split("\t")
            code, iso3, source_name, continent = fields[0], fields[1], fields[4], fields[8]
            props = labels.get({"PS": "PSX", "XK": "KOS", "SS": "SDS"}.get(code, iso3))
            if props is None and code in NO_MAP_LABEL:
                props = {"name": NO_MAP_LABEL[code], "keys": name_key(NO_MAP_LABEL[code])}
            if props is None:
                continue
            codes[code] = Country(code, props["name"], continent)
            for alias in (source_name, props["name"], *props["keys"].split("|")):
                names.setdefault(name_key(alias), codes[code])
    for alias, code in (COUNTRY_ALIASES | FORMER_COUNTRIES).items():
        names[name_key(alias)] = codes[code]
    return names, codes


def exact_places(gazetteer, lookups):
    """GeoNames entries whose name or alternate name is exactly one asked for, inside its country."""
    wanted_by_country = defaultdict(set)
    for code, text in lookups:
        wanted_by_country[code].add(name_key(text))
    places = defaultdict(dict)
    with ZipFile(gazetteer / "allcountries" / "allCountries.zip") as archive, archive.open("allCountries.txt") as stream:
        for line in stream:
            fields = line.split(b"\t", 15)
            code = fields[8].decode("ascii")
            wanted = wanted_by_country.get(code)
            if not wanted:
                continue
            names = name_key(b"\t".join(fields[1:4]).decode("utf-8")).split("\t")
            main = set(names[:2])
            alternates = names[2].split(",") if len(names) > 2 else []
            for key in wanted.intersection([*main, *alternates]):
                gid = fields[0].decode("ascii")
                places[(code, key)][gid] = GeoName(
                    gid, fields[1].decode("utf-8"), float(fields[4]), float(fields[5]),
                    fields[6].decode("ascii"), fields[7].decode("ascii"), fields[10].decode("utf-8"),
                    int(fields[14] or 0), key in main)
    return places


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def pick(candidates, area, in_region):
    """(level, place) out of the GeoNames entries of one name, or None when it stays a choice.

    A village counts only by its main name: alternate names turn regions into villages (Mewar -> Basi).
    A district seat, or a town ten times larger than its namesakes, counts only when the source names
    its first-level region.
    """
    towns = [p for p in candidates if p.feature_class == "P" and p.feature_code not in {"PPLH", "PPLQ", "PPLX", "PPLW"}]
    regions = [p for p in candidates if p.feature_code in {"ADM1", "ADM2", "RGN", *ISLANDS}]
    if not area:
        for seats in ({"PPLC", "PPLA"}, {"PPLA2"} if in_region else set()):
            found = [p for p in towns if p.feature_code in seats]
            if len(found) == 1:
                return "settlement", found[0]
        towns = [p for p in towns if p.main_name] or towns
        if len(towns) == 1 and towns[0].main_name and all(p.admin1 == towns[0].admin1 for p in regions):
            return "settlement", towns[0]
        towns.sort(key=lambda p: -p.population)
        if in_region and towns and towns[0].population >= 5000 and all(p.population * 10 <= towns[0].population for p in towns[1:]):
            return "settlement", towns[0]        # flagged by the caller: the largest of several namesakes
        if towns:
            return None
    first = [p for p in regions if p.feature_code == "ADM1"]
    if len(first) > 1:                           # Shanxi is an alternate spelling of Shaanxi
        first = [p for p in first if p.main_name]
    if len(first) == 1:
        return "region", first[0]
    if regions and all(km((a.latitude, a.longitude), (b.latitude, b.longitude)) <= 60 for a in regions for b in regions):
        order = ("ISL", "ISLS", "ATOL", "ISLET", "ADM2", "RGN")
        return "region", min(regions, key=lambda p: (order.index(p.feature_code), int(p.id)))
    return None


def plain(text):
    """Letters only, without accents: "Bundi" = "Būndi", "Xi'an" = "Xi’an"."""
    text = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    return "".join(c for c in text.casefold() if c.isalnum())


# ------------------------------------------------------------------ places

@dataclass(frozen=True)
class Placed:
    level: str                                   # settlement, region, country or unresolved
    country: str | None = None
    label: str | None = None
    point: tuple[float, float] | None = None
    source: str | None = None
    former_name: str | None = None
    issue: str | None = None


@dataclass(frozen=True)
class Reading:
    """One source place value: the countries it names, wider areas, and its parts from the most precise up."""
    codes: frozenset
    broad: frozenset
    parts: tuple
    hedged: bool
    issues: tuple = ()


class Resolver:
    """Source values against the desk-review table first, then exact GeoNames names inside the country."""

    def __init__(self, gazetteer, review=REVIEW):
        data = json.loads(Path(review).read_text(encoding="utf-8")) if isinstance(review, (str, Path)) else review
        self.names, self.codes = read_countries(gazetteer)
        self.terms = {name_key(k): v for k, v in data["terms"].items()}
        self.texts = data["texts"]
        self.broad = {name_key(k): v for k, v in data["broad"].items()}
        self.country_points = data["country_points"]
        self.attributions = data["attributions"]
        self.cultures = set(data["cultures"])
        self.places = {}

    def country(self, text):
        return self.names.get(name_key(text))

    @lru_cache(maxsize=None)
    def read(self, raw):
        text = re.sub(r"\(\s*\)", "", HEDGE_PHRASE.sub(" ", SIDE_NOTE.sub("", raw)))
        hedged, issues = bool(HEDGE.search(raw)), []
        parts, codes, broad, wider, choice = [], set(), set(), set(), False
        for part in reversed([" ".join(p.split()) for p in re.split(r"[,;]", text) if p.strip()]):
            if NEAR.match(part):
                part = NEAR.sub("", part)
                issues.append("the source says near")
            key = name_key(part)
            if self.country(part) and codes & {"US", "CA"} and self.country(part).code not in WITHIN:
                if not choice:                   # "Georgia, United States", "Lebanon, Ohio, USA"
                    parts.append(part)
            elif self.country(part):
                codes.add(self.country(part).code)
            elif key in self.terms and codes <= {self.terms[key]["cc"]}:    # not Delhi, Louisiana
                codes.add(self.terms[key]["cc"])
                if not choice:
                    parts.append(part)
            elif key in self.broad:
                wider.add(part)
                if codes and self.broad[key] == "home" and not choice:     # "Rome, Italy"
                    parts.append(part)
            else:
                options = [o.strip() for o in CHOICE.split(part) if o.strip()]
                named = [self.country(o) for o in options]
                wide = [o for o in options if name_key(o) in self.broad]
                if len(options) > 1 and (any(named) or wide):
                    codes.update(c.code for c in named if c)
                    broad.update(o for o, c in zip(options, named) if not c)
                    issues.append("alternative places")
                elif len(options) > 1:
                    issues.append("alternative places inside one area")
                    choice = True
                elif not choice:                 # a name before a choice cannot be tied to either
                    parts.append(part)
        if not codes:                            # "Ghana, West Africa, Africa" is Ghana; "West Africa, Africa" is an area
            broad |= wider
        codes -= {WITHIN[c] for c in codes if c in WITHIN}
        return Reading(frozenset(codes), frozenset(broad), tuple(reversed(parts)), hedged, tuple(dict.fromkeys(issues)))

    def outside(self, raw):
        """True: names a place outside Europe, the United States and Canada; False: only inside; None: not known."""
        text = self.texts.get(raw)
        if text and "home" in text:
            return not text["home"]
        if text and ("hold" in text or "unlocated" in text):
            return True
        if text and "cc" in text:
            return not self.codes[text["cc"]].home
        reading = self.read(raw)
        known = [not self.codes[c].home for c in reading.codes]
        known += [{"outside": True, "home": False}.get(self.broad.get(name_key(b))) for b in reading.broad]
        if True in known:
            return True
        return None if None in known or not known else False

    def lookups(self, raws):
        for raw in raws:
            reading = self.read(raw)
            if len(reading.codes) == 1 and raw not in self.texts:
                for part in reading.parts:
                    yield from ((next(iter(reading.codes)), p) for p in {part, AREA_WORD.sub("", part)})

    def load(self, gazetteer, raws):
        self.places = exact_places(gazetteer, self.lookups(raws))

    def place(self, raws, hedged=False):
        """One place for the origin values of a record."""
        raws = list(dict.fromkeys(raws))
        found = [self.place_one(raw, hedged) for raw in raws]
        if len(found) == 1:
            return found[0]
        if len({p.label for p in found}) == 1 and found[0].label:
            return found[0]
        held = next((p for p in found if p.issue == TERRITORIAL), None)
        if held:
            return held
        countries = {p.country for p in found}
        if len(countries) == 1 and None not in countries:
            return self.at_country(countries.pop(), any(p.label.endswith("?") for p in found),
                                   "several places in one country")
        return Placed("unresolved", issue="several source places")

    def at_country(self, country, hedged, issue=None, former=None):
        point = self.country_points.get(country)
        return Placed("country", country, country + ("?" if hedged else ""), tuple(point) if point else None,
                      "existing country point" if point else None, former, issue)

    def place_one(self, raw, hedged=False):
        reading = self.read(raw)
        hedged = hedged or reading.hedged
        mark = "?" if hedged else ""
        if raw in self.texts:
            entry = self.texts[raw]
            if "hold" in entry:
                return Placed("unresolved", issue=entry["hold"])
            if "unlocated" in entry:
                return Placed("unresolved", issue=entry["unlocated"])
            return self.reviewed(entry, mark, None)
        if reading.codes and reading.codes <= {"IL", "PS"}:
            return Placed("unresolved", issue=TERRITORIAL)
        if len(reading.codes) > 1 or reading.codes and reading.broad:
            return Placed("unresolved", issue="several source countries")
        if not reading.codes:
            return Placed("unresolved", issue="area of several countries" if reading.broad
                          else "no country recognised in the source" if raw.strip() else "no source place")
        code = next(iter(reading.codes))
        missed, issues = [], list(reading.issues)
        for index, part in enumerate(reading.parts):
            wider = f"placed at a wider area; not found: {', '.join(missed)}" if missed else None
            term = self.terms.get(name_key(part))
            if term and term["cc"] == code:
                return self.reviewed(term, mark, "; ".join(filter(None, (wider, *issues))) or None)
            area = bool(AREA_WORD.search(part))
            hits = {}
            for text in dict.fromkeys((part, AREA_WORD.sub("", part))):
                hits.update(self.places.get((code, name_key(text)), {}))
            hits = list(hits.values())
            admin1 = self.admin1(code, reading.parts[index + 1:])
            if admin1:
                hits = [p for p in hits if p.admin1 == admin1]
            chosen = pick(hits, area, bool(admin1))
            if chosen:
                level, point = chosen
                rivals = sum(p.feature_class == "P" and p.main_name for p in hits)
                if level == "settlement" and rivals > 1 and point.feature_code in {"PPL", "PPLA3", "PPLA4"}:
                    issues.append(f"largest of {rivals} places of this name in the region")
                others = f"; {len(hits)} entries of this name" if len(hits) > 1 else ""
                # The source's spelling, unless GeoNames knows the place by another name today.
                core = AREA_WORD.sub("", part) if level == "region" else part
                name = core if level == "region" or plain(core) == plain(point.name) else point.name
                name = name.replace("’", "'")
                return Placed(level, self.codes[code].label, name + mark, (point.latitude, point.longitude),
                              f"GeoNames {point.id} ({point.feature_code}){others}", None,
                              "; ".join(filter(None, (wider, *issues))) or None)
            missed.append(part)
        if missed:
            issues.insert(0, f"country level; not found: {', '.join(missed)}")
        former = next((name for name, cc in FORMER_COUNTRIES.items() if cc == code and
                       name_key(name) in name_key(raw)), None)
        return self.at_country(self.codes[code].label, hedged, "; ".join(issues) or None, former)

    def admin1(self, code, wider):
        """The first-level region a wider part names, to tell namesakes apart."""
        for part in wider:
            term = self.terms.get(name_key(part))
            if term and term["cc"] == code:
                if term.get("admin1"):
                    return term["admin1"]
                continue
            found = {p.admin1 for text in (part, AREA_WORD.sub("", part))
                     for p in self.places.get((code, name_key(text)), {}).values() if p.feature_code == "ADM1"}
            if len(found) == 1:
                return found.pop()
        return None

    def reviewed(self, entry, mark, issue):
        country = entry.get("country") or self.codes[entry["cc"]].label
        if entry.get("level") == "country":
            point = self.country_points.get(country)
            return Placed("country", country, country + mark, tuple(point) if point else None, entry["source"],
                          entry.get("former_name"), issue or entry.get("issue"))
        return Placed(entry.get("level", "region"), country, entry["label"].rstrip("?") + mark, tuple(entry["point"]),
                      entry["source"], entry.get("former_name"), issue or entry.get("issue"))


# ------------------------------------------------------------------ records

def entries(record, group):
    return [(i.get("label") or "", (i.get("content") or "").strip())
            for i in (record["content"].get("freetext") or {}).get(group, []) if (i.get("content") or "").strip()]


def origins(record, unit):
    """([(source value, hedged by its label)], [(label, value) of every other place])."""
    made, other = [], []
    for label, value in entries(record, "place"):
        role = HEDGE_PHRASE.sub("", label).strip().casefold()
        if role in ORIGIN_ROLES[unit]:
            made.append((value, bool(HEDGE.search(label))))
        else:
            other.append((label, value))
    if unit == "nmaahc":                         # one role per record, the most direct one it gives
        for role in ("place made", "place printed", "place captured"):
            same = [(v, bool(HEDGE.search(label))) for label, v in entries(record, "place")
                    if HEDGE_PHRASE.sub("", label).strip().casefold() == role]
            if same:
                photograph = any("Photograph" in v for _, v in entries(record, "setName") + entries(record, "objectType"))
                if role == "place captured" and not photograph:
                    # On letters and deeds "captured" lists the places the text speaks of.
                    return [], [(label, v) for label, v in entries(record, "place")]
                return same, [p for p in other]
    return made, other


# Words of credit lines and artist entries that are not names.
NOT_NAMES = set("""gift bequest purchase transfer museum museums collection collections fund funds from through the and
    estate memory honor honour various donors donor anonymous courtesy given bought presented by in of for with
    american english french german italian japanese chinese korean indian egyptian dutch british spanish scottish irish
    swiss austrian belgian swedish danish persian mexican turkish russian active born died century unidentified unknown
    smithsonian national african history culture asian art arts gallery freer sackler institution cooper hewitt union
    design company textile textiles council library city new york friends general acquisitions endowment advancement
    science society school studio workshop attributed style after circle possibly probably artist artists maker
    united states america japan china india egypt iran mexico persia korea turkey syria paris london kyoto tokyo
    collected found king queen emperor prince princess saint white black green brown gold silver stone wood rose flower
    house garden church street president court east west north south central royal public private family trust
    foundation charity exchange dept department education designs drawings prints decorative regional center institute
    miss mrs mr dr sir lady lord count jr sr ph ltd inc co sons son brothers bros mme madame wife daughter late his her
    their its who whom this that lives lived works worked member members staff young old man woman men women
    or not is was one two three""".split())
OWNER_PHRASE = re.compile(
    r"\b(?:owned|worn|used|made|designed|created|carried|collected|given|written|signed|painted|photographed|taken|"
    r"commissioned|published|printed|issued|recorded|performed|donated|carved|presented)\s+(?:by|to|for)\s+(?-i:[A-Z])|"
    r"\b(?:belong(?:ed|ing) to|property of|from the collection of|bequest of|gift of|after|by)\s+(?-i:[A-Z])|"
    r"(?-i:[A-Z])\w+[’']s\b", re.I)


def words(text):
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c)).casefold()
    return re.findall(r"[^\W\d_]{3,}", text)


def name_words(record):
    """Words of the makers', donors', collectors' and owners' names a record gives."""
    texts = [v for label, v in entries(record, "name") if label not in {"Subject of", "Subject", "Sitter"}]
    texts += [v for label, v in entries(record, "notes") if label in {"Previous custodian or owner"}]
    texts += [v for _, v in entries(record, "creditLine")]
    return {w for text in texts for w in words(text)} - NOT_NAMES


def artifact_type(record):
    values = entries(record, "objectType")
    named = [v for label, v in values if label == "Object Name"] or [v for _, v in values]
    return named[0][:1].upper() + named[0][1:] if named else None


def source_title(record):
    title = (record["content"]["descriptiveNonRepeating"].get("title") or {}).get("content") or record.get("title") or ""
    return " ".join(html.unescape(re.sub(r"</?[A-Za-z][^>]*>", "", title)).split())


def title_of(record):
    """(title, True when the source title may name a person and the artifact type stands in for it)."""
    title = source_title(record)
    if title and (OWNER_PHRASE.search(title) or set(words(title)) & name_words(record)):
        kind = artifact_type(record)
        return (None if kind and set(words(kind)) & name_words(record) else kind), True
    return title or artifact_type(record), False


def remains_reasons(record):
    groups = ("notes", "physicalDescription", "objectType", "topic", "objectRights")
    # Provenance and exhibition notes speak of other things than the artifact.
    text = " ".join(v for g in groups for label, v in entries(record, g)
                    if label not in {"Provenance", "Exhibition History", "Previous custodian or owner"})
    text += " " + ((record["content"]["descriptiveNonRepeating"].get("title") or {}).get("content") or "")
    found = []
    if REMAINS.search(text):
        found.append("possible human remains: " + ", ".join(sorted({m[0].casefold() for m in REMAINS.finditer(text)})))
    if NOTICE.search(text):
        found.append("possible sacred or sensitive artifact: " + ", ".join(sorted({m[0].casefold() for m in NOTICE.finditer(text)})))
    return found


def attribution(record, resolver):
    """The reviewed museum statement on the maker's community, if the record still carries it word for word."""
    found = resolver.attributions.get(record["content"]["descriptiveNonRepeating"]["record_ID"])
    if not found:
        return None
    text = " ".join(v for group in (record["content"].get("freetext") or {}) for _, v in entries(record, group))
    return found if found["quote"] in text else None


def ancient(record, places):
    """Made in Greece, Italy or Cyprus and dated by the museum to antiquity (before 500 CE)."""
    if not any(re.search(r"\b(?:Greece|Italy|Cyprus|Roman|Rome)\b", p) for p in places):
        return False
    years = parse_years(next((v for label, v in entries(record, "date") if label == "Date"), None))
    return years[1] is not None and years[1] <= 500


def scope(record, unit, resolver):
    """-> (decision, reason, origin values). Decisions: map, review, out."""
    made, other = origins(record, unit)
    raws = [value for value, _ in made]
    outside = [resolver.outside(raw) for raw in raws]
    named = attribution(record, resolver)
    if any(outside):
        return "map", None, raws
    if raws and None in outside and not named:
        return "review", "origin not recognised", raws
    if named or ancient(record, raws):
        return "map", None, raws
    elsewhere = [f"{label}: {value}" for label, value in other if resolver.outside(value)]
    if elsewhere:
        return "review", "a place outside Europe, the US and Canada, but not as the place made or found", raws
    if unit == "nmaahc":
        return "review", "no museum statement on the maker's community", raws
    if raws or other:
        return "out", "origin in Europe, the US or Canada" if raws else "other place in Europe, the US or Canada", raws
    cultures = (record["content"].get("indexedStructured") or {}).get("culture") or []
    if unit == "fsg" and any(c in resolver.cultures for c in cultures):
        return "map", None, raws                 # no place text: unlocated
    return "review", "no place; the record does not say whether it is in scope", raws


def map_record(record, unit, placed, raws):
    data = record["content"]["descriptiveNonRepeating"]
    institution, city, id_label = UNITS[unit]
    inventory = next((v for label, v in entries(record, "identifier") if label == id_label), None)
    date = next((v for label, v in entries(record, "date") if label == "Date"), None)
    start, end = parse_years(date)
    title, _ = title_of(record)
    lat, lon = placed.point or (None, None)
    notes = [f"record {data['record_ID']}", placed.source, placed.issue, "desk review, not verified"]
    return {
        "institution_name": institution,
        "institution_place": f"{city}, United States",
        "institution_city_en": city,
        "institution_country_en": "United States",
        "object_id": stable_object_id(data["record_ID"]),
        "title": title,
        "source_link": source_link(record, unit),
        "inventory_number": inventory,
        "place_name": "; ".join(dict.fromkeys(raws)) or None,
        "country_en": placed.country,
        "city_en": placed.label.rstrip("?") if placed.level == "settlement" else None,
        "place_name_normalized": placed.label,
        "historical_name": placed.former_name,
        "latitude": lat,
        "longitude": lon,
        "object_date": date,
        "time": [{"time_name": date, "time_start": start, "time_end": end}] if start is not None else [],
        "acquisition_year": acquisition_year(unit, {}, inventory),
        "geocoder_source": "smithsonian",
        "geocoding_status": "ambiguous" if placed.issue else "ok",
        "geocoding_notes": "[smithsonian] " + "; ".join(n for n in notes if n),
        "img_url": image_url((data.get("online_media") or {}).get("media", [])),
        "image_rights": CC0_URI,
        "review_status": None,
    }


WESTERN = re.compile(r"\b(American|British|French|German|Italian|English|Scottish|Dutch|Spanish|Austrian|Swedish|Belgian|Swiss|"
                     r"Danish|Canadian)\b")


def western_maker(record):
    """Nationalities in Europe, the US and Canada the museum's maker entries give, for a scope decision."""
    makers = " ".join(v for label, v in entries(record, "name")
                      if not re.search(r"donor|collector|owner|subject|sitter|custodian", label, re.I))
    return sorted(set(WESTERN.findall(re.sub(r"(?:African|Native|Asian|Latin)[ -]American", "", makers))))


def source_link(record, unit):
    data = record["content"]["descriptiveNonRepeating"]
    return data["guid"] if unit == "chndm" else data["record_link"]


def map_units(data_dir, units, gazetteer):
    resolver = Resolver(gazetteer)
    counts, selected = defaultdict(Counter), []
    for unit in units:
        for record in read_unit(data_dir, unit):
            data = record["content"]["descriptiveNonRepeating"]
            counts[unit]["records"] += 1
            if not image_url((data.get("online_media") or {}).get("media", [])):
                counts[unit]["left out: no CC0 image"] += 1
                continue
            counts[unit]["records with a CC0 image"] += 1
            decision, reason, raws = scope(record, unit, resolver)
            if decision == "out":
                counts[unit][f"left out: {reason}"] += 1
                continue
            selected.append((unit, record, decision, reason, raws))
    resolver.load(gazetteer, {raw for *_, raws in selected for raw in raws})
    files = {name: [] for name in ("objects", "review", "flagged", "titles_to_review", "makers_to_review")}
    levels, countries, unresolved, reasons = defaultdict(Counter), defaultdict(Counter), Counter(), defaultdict(Counter)
    for unit, record, decision, reason, raws in selected:
        data = record["content"]["descriptiveNonRepeating"]
        ref = {"record": data["record_ID"], "source_link": source_link(record, unit)}
        held = remains_reasons(record) if decision == "map" else []
        if decision == "review" or held:
            for text in held or [reason]:
                reasons[unit][text.split(":")[0]] += 1
            files["review"].append({**ref, "reasons": held or [reason],
                                    "places": [f"{label}: {value}" for label, value in entries(record, "place")]})
            continue
        made, _ = origins(record, unit)
        placed = resolver.place(raws, any(h for _, h in made)) if raws else Placed("unresolved", issue="no source place")
        if placed.issue == TERRITORIAL:
            reasons[unit][placed.issue] += 1
            files["review"].append({**ref, "reasons": [placed.issue], "places": raws})
            continue
        mapped = map_record(record, unit, placed, raws)
        files["objects"].append(mapped)
        levels[unit][placed.level] += 1
        countries[unit][placed.country or "(none)"] += 1
        if placed.level == "unresolved":
            unresolved[mapped["place_name"] or "(no place text)"] += 1
        if placed.issue:
            files["flagged"].append({**ref, "place_name": mapped["place_name"], "label": placed.label, "reason": placed.issue})
        if western_maker(record):
            files["makers_to_review"].append({**ref, "place_name": mapped["place_name"], "maker": western_maker(record)})
        title, withheld = title_of(record)
        if withheld:
            files["titles_to_review"].append({**ref, "used": title, "title": source_title(record)})
    report = {"counts": counts, "mapped": {u: sum(c.values()) for u, c in levels.items()}, "place_levels": levels,
              "countries": {u: dict(c.most_common()) for u, c in countries.items()}, "review_reasons": reasons,
              "flag_reasons": Counter(f["reason"].split(":")[0] for f in files["flagged"]),
              "western_makers": Counter(f["record"].split("_")[0] for f in files["makers_to_review"]),
              "titles_replaced": len(files["titles_to_review"]), "unresolved_places": dict(unresolved.most_common(100))}
    return report, files


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("fetch", "map"))
    parser.add_argument("--unit", action="append", choices=list(UNITS))
    parser.add_argument("--data-dir", type=Path, default=DATA)
    parser.add_argument("--gazetteer", type=Path, default=GAZETTEER)
    parser.add_argument("--write", action="store_true", help="map: write smithsonian_*.json to the data directory")
    args = parser.parse_args()
    units = args.unit or list(UNITS)
    if args.command == "fetch":
        try:
            fetch(args.data_dir, units)
        except StopFetch as exc:
            parser.exit(1, f"Stopped: {exc}\n")
        return
    report, files = map_units(args.data_dir, units, args.gazetteer)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if args.write:
        for name, value in {"report": report, **files}.items():
            (args.data_dir / f"smithsonian_{name}.json").write_text(
                json.dumps(value, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

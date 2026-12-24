#!/usr/bin/env python3
"""
scrape_joconde.py — artifacts of French museums from the Joconde open data, for exsitu

Source: the Ministry of Culture's "Collections des musées de France : base Joconde"
CSV (Licence Ouverte 2.0, ~1.08 M rows). Joconde is the access route, not a
collection: every record is attributed to its own museum (Nom_officiel_musee, Ville).

Commands (local files under etl/data/joconde/ only; never the database):

  rows    stream the CSV once, keep the rows in scope as JSONL
  map     rows -> records, with a report; a dry run unless --write is given
  fetch   links and photo credits of public record pages; a 200-record pilot
          unless --all is given (see IMAGES)
  images  rights report of the fetched pages, and joconde_images_held.jsonl

SCOPE: the Domaine field names Africa, Asia, Oceania, the Americas, Egypt, the
Islamic world or the Orient (DOMAINS). The musée du Louvre is left out; it is
indexed from its own site. Louvre deposits in other museums are marked.

ORIGIN RULE: Lieu_de_creation_utilisation and Decouverte_collecte, read with their
qualifiers. Places of making and finding count, and so do places without a
qualifier (noted). A place of use alone, or a place of collecting alone, goes to
review. Ecole_pays is never an origin. Where both fields give one country, the more
precise place is used; where they give different countries the record is reviewed.
European origins, and works of a European school, go to a review file.

PLACES: French names through joconde_places.json, then exact GeoNames names inside
that country (case, accents, apostrophes and hyphens aside). One match gives a
point; otherwise the next broader name of the same record, otherwise the country.
No fuzzy matching.

PEOPLE: Auteur and Ancienne_appartenance are read only to recognise names. Titles
are not mapped. Discoverers and collectors are cut out of place_name, and any
place text that is not recognised as a place is withheld for a name check.

IMAGES: img_url is null in every record. The links in joconde_images_held.jsonl are
for local reference only; neither the import nor the site may read that file.
"""

from __future__ import annotations

import argparse
import csv
import fcntl
import html
import io
import json
import random
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen
from zipfile import ZipFile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sources.scrape_wmw import km, label_of as geonames_label, stable_object_id

ETL = Path(__file__).resolve().parents[1]
DATA = ETL / "data" / "joconde"
GAZETTEER = ETL / "data" / "gazetteer"
PLACES_FILE = Path(__file__).with_name("joconde_places.json")
LABELS_FILE = ETL.parent / "frontend" / "public" / "country-labels.geojson"
CSV_URL = "https://ministere-culture.s3.sbg.io.cloud.ovh.net/POP/joconde.csv"
RECORD = "https://pop.culture.gouv.fr/notice/joconde/"
IMAGE_TERMS = "https://pop.culture.gouv.fr/conditions-generales-utilisation"
UA = {"User-Agent": "research-client"}
LOUVRE = "M5031"
PILOT_SIZE = 200
SEED = 20261223
RETRY_WAITS = (5, 15, 45, 120)
MAX_SKIPS_IN_A_ROW = 5

# Domaine values in scope, as folded by key(). Left out on purpose: chypriote, punique,
# phénicien, byzantin, "mémoire de l'esclavage" and "migrations humaines".
DOMAINS = {
    "afrique", "afrique du nord", "afrique subsaharienne", "afrique centrale", "afrique occidentale",
    "egyptien", "egypte", "copte",
    "asie", "asie (domaine)", "asie orientale", "asie occidentale", "asie meridionale", "asie centrale",
    "asie centrale (domaine)", "asie du sud est", "asie du sud est (domaine)",
    "chine", "chine (domaine)", "japon (domaine)", "coree (domaine)", "vietnam (domaine)", "inde (domaine)",
    "thailande (domaine)", "cambodge", "cambodge (domaine)", "mongolie (domaine)", "caucase (domaine)",
    "iran (domaine)", "perse", "luristan (domaine)", "ziwiye (domaine)", "ottoman",
    "civilisations de l'islam", "art de l'islam",
    "oceanie", "amerique", "amerique du nord", "amerique centrale", "amerique du sud",
    "amerique du sud : croyances coutumes", "amerindien", "precolombien", "azteque", "inuit",
    "ethnologie extra europeenne",
}
# Museums in the overseas departments: an origin in the same territory is not ex situ.
OVERSEAS = {
    "Saint-Pierre-de-la-Martinique": "Martinique", "Fort-de-France": "Martinique",
    "Pointe-à-Pitre": "Guadeloupe", "Cayenne": "French Guiana", "Saint-Gilles-les-Hauts": "Reunion",
}
# Countries the map labels do not list on their own, and labels GeoNames spells differently.
EXTRA_CODES = {"Reunion": "RE", "Martinique": "MQ", "Guadeloupe": "GP", "French Guiana": "GF", "Mayotte": "YT"}
PARENT_STATES = {"France", "United States", "United Kingdom", "Denmark", "Netherlands", "Korea"}
# "Corée" alone: the undivided country, with the label and point the index already uses.
KOREA = ("korea", 38.62545, 127.55127)
EUROPEAN_SCHOOL = {
    "france", "francaise", "italie", "europe", "flandres", "pays bas", "grande bretagne", "allemagne", "grece",
    "portugal", "espagne", "belgique", "suisse", "autriche", "angleterre", "russie", "art colonial",
}


def fold(text):
    """Case, accents, apostrophes, hyphens and repeated spaces do not distinguish names."""
    text = unicodedata.normalize("NFKD", text.replace("’", "'").replace("`", "'"))
    text = "".join(c for c in text if not unicodedata.combining(c)).casefold()
    return " ".join(re.sub(r"[-‐‑–—_\s]+", " ", text).split())


def in_scope(domaine):
    return any(fold(value) in DOMAINS for value in domaine.split(";"))


# --------------------------------------------------------------------- rows

def read_csv(stream):
    csv.field_size_limit(2**24)
    reader = csv.DictReader(stream, delimiter="|", restkey="_extra")
    missing = {"Reference", "Domaine", "Presence_image", "Lieu_de_creation_utilisation", "Decouverte_collecte",
               "Numero_inventaire", "Nom_officiel_musee", "Code_Museofile", "Ville"} - set(reader.fieldnames or [])
    if missing:
        raise ValueError(f"CSV fields missing: {', '.join(sorted(missing))}")
    for row in reader:
        if "_extra" in row or None in row.values():
            raise ValueError(f"Malformed CSV row on line {reader.line_num}")
        yield row


def cmd_rows(args):
    path = args.data_dir / "joconde_rows.jsonl"
    scratch = path.with_suffix(".tmp")
    total, kept, values = 0, 0, Counter()
    if args.csv:
        source, size = args.csv.open("rb"), None
    else:
        source = urlopen(Request(CSV_URL, headers=UA), timeout=120)
        size = int(source.headers["Content-Length"])
        print(f"{CSV_URL}: {size:,} bytes, {source.headers['Last-Modified']}")
    with source, scratch.open("w", encoding="utf-8") as out:
        for row in read_csv(io.TextIOWrapper(io.BufferedReader(source, 1 << 20), encoding="utf-8-sig", newline="")):
            total += 1
            if in_scope(row["Domaine"]):
                kept += 1
                values.update(v.strip() for v in row["Domaine"].split(";") if fold(v) in DOMAINS)
                out.write(json.dumps({k: v for k, v in row.items() if v}, ensure_ascii=False) + "\n")
    # http.client reports a short body as an end of file, so a broken stream is caught here.
    if size is not None and getattr(source, "length", 0):
        raise ValueError(f"The CSV stream ended {source.length:,} bytes early")
    scratch.replace(path)
    print(f"{total:,} rows, {kept:,} in scope -> {path}")
    for value, count in values.most_common():
        print(f"  {count:>6,}  {value}")


def load_rows(path):
    rows = {}
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["Reference"] in rows:
                raise ValueError(f"Duplicate Reference {row['Reference']}")
            rows[row["Reference"]] = row
    return rows


def record_link(reference):
    """Public POP page of a record. References hold letters, digits and dots only."""
    return RECORD + quote(reference.strip(), safe="")


# ------------------------------------------------------------------- people

TITLES = re.compile(r"\b(?:mr|mme|mlle|monsieur|madame|dr|docteur|colonel|capitaine|lieutenant|commandant|general|"
                    r"amiral|comte|comtesse|baron|abbe|reverend|pere|mission|expedition|collection|legs|don)\b")


def tokens(text):
    return frozenset(t for t in re.findall(r"[a-z]+", fold(text)) if len(t) > 1)


class People:
    """Names in Auteur, Ancienne_appartenance and the discoverer/collector notes of all rows."""

    def __init__(self, rows):
        self.full, self.last = set(), set()
        for row in rows:
            values = re.split(r"[;,]", row.get("Auteur", ""))
            values += re.split(r"[;,]", row.get("Ancienne_appartenance", ""))
            for group in re.findall(r"\(([^()]*(?:découvreur|collecteur)[^()]*)\)", row.get("Decouverte_collecte", "")):
                values += re.split(r"[;,]", group)
            for value in values:
                value = re.sub(r"\([^()]*\)|\d+", " ", value).strip()
                name = tokens(value)
                if len(name) >= 2 and re.match(r"[A-ZÀ-Ý]", value):
                    self.full.add(name)
                    self.last.add(fold(value.split()[0]))

    def is_name(self, text):
        name = tokens(text)
        return bool(TITLES.search(fold(text))) or (len(name) >= 2 and name in self.full)

    def in_text(self, text):
        """A full name of the list, or a title such as "Mme", inside running text."""
        words = tokens(text)
        return any(len(name) >= 2 and name <= words for name in self.full)


# -------------------------------------------------------------- place fields

ROLES = (
    ("use", re.compile(r"^lieux? d'utilisation")),
    ("made", re.compile(r"^lieux? (?:de |d'|du )?(?:creation|craetion|execution|fabrication|impression|edition|production)")),
    ("found", re.compile(r"^lieux? de (?:decouverte|provenance)")),
    ("collected", re.compile(r"^lieux? de collecte")),
    ("other", re.compile(r"^lieux? (?:d'|de |du )")),
)
PERSON_ROLE = re.compile(r"\b(?:decouvreurs?|collecteurs?)\b")
DATE = re.compile(r"\bdates? de\b|^(?:entre |avant |apres |vers |annees? |debut |fin |\d)|\bsiecle\b|\b1[5-9]\d\d\b|\b20[0-2]\d\b"
                  r"|^(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b")
# How or on what kind of site: no place name.
GENERIC = re.compile(
    r"^(?:fouilles?(?: .*)?|prospection.*|(?:decouverte|collecte|enquete|mission)(?: (?:fortuite|ethno\w+|archeo\w+))?|"
    r"pdecv.*|site(?: .*)?|necropole|temple|tombe|sepulture|habitat|ville|village|pays|ile|iles|etat|province|"
    r"region(?: .*)?|prefecture|departement|division du territoire|riviere|fleuve|dragage|environs(?: de)?|"
    r"dom tom|nord|sud|est|ouest|(?:provenance )?inconnue?s?|provenance indeterminee|indetermine|geographie.*|cote \w+|"
    r"antiquites|afrique du sud est|lieu)$")
# "région de X", "Île d'X": the name proper, tried after the full text.
PREFIX = re.compile(r"^(?:(?:grande )?(ile|iles|archipel|l'archipel)|region|province|etat|ville|village|district|wilaya|"
                    r"departement|environs|presqu'ile|vallee|oasis)"
                    r" (?:de la |de l'|des |du |de |d')(.+)$")
ISLAND = {"ISL", "ISLS", "ISLET", "ISLT", "ATOL", "ISLF"}


def role_of(text):
    text = fold(text)
    return next((role for role, pattern in ROLES if pattern.search(text)), None)


@dataclass
class Statement:
    """One place path with its qualifiers: "Asie, Chine, Canton (lieu d'exécution)"."""
    parts: list = field(default_factory=list)
    roles: set = field(default_factory=set)
    uncertain: bool = False
    unclear: bool = False           # qualifiers inside the path that belong to different places


def split_groups(text):
    """Top-level text and parenthesised groups with their positions."""
    out, depth, start = [], 0, 0
    for i, char in enumerate(text):
        if char == "(":
            if depth == 0:
                if i > start:
                    out.append(("text", start, i, text[start:i]))
                start = i
            depth += 1
        elif char == ")" and depth:
            depth -= 1
            if depth == 0:
                out.append(("group", start, i + 1, text[start + 1:i]))
                start = i + 1
    if start < len(text):
        kind = "group" if depth else "text"
        out.append((kind, start, len(text), text[start + (1 if depth else 0):]))
    return out


def split_parts(text):
    return [" ".join(p.split()) for p in re.split(r"[,;]| : |(?<=\D)[()]", text.replace("\xa0", " ")) if p.strip(" .")]


def parse_places(value, known, people, find_field=False):
    """Statements of one field, the field text without people, and whether text was withheld.

    known(part) tells whether a part is a listed place name. In the find field, unlisted
    text without a place qualifier may be a person; it is kept only if known.
    """
    statements, current = [Statement()], None
    cuts, withheld, bare_role_at = [], [], None

    def add(part, qualified):
        clean = part.replace("?", " ").strip(" .[]#@")
        if "?" in part:
            statements[-1].uncertain = True
        if not re.search(r"[^\W\d_]", clean) or DATE.search(fold(clean)) or GENERIC.match(fold(clean)):
            return True
        if not known(clean) and (people.is_name(clean) or (find_field and not qualified)):
            return False
        statements[-1].parts.append(clean)
        return True

    closed = False
    for kind, start, end, text in split_groups(value):
        parts = split_parts(text)
        roles = [role for role in map(role_of, parts) if role]
        places = [part for part in parts if not role_of(part)]
        if kind == "group":
            if PERSON_ROLE.search(fold(text)):
                cuts.append((start, end))
                continue
            if not roles and any(DATE.search(fold(part)) for part in places) and not any(map(known, places)):
                if any(people.is_name(part) for part in places) or find_field and re.search(r"[A-Z][a-z]+ [A-Z]", text):
                    cuts.append((start, end))
                continue
            results = [add(part, bool(roles)) for part in places]
            if not all(results):
                cuts.append((start, end))
                withheld += [part for part, ok in zip(places, results) if not ok]
            if roles:
                statements[-1].roles.update(roles)
                closed = True
            continue
        if closed and places and not find_field:      # a new path follows the closing qualifier
            statements.append(Statement())
            bare_role_at = None
        closed = closed and not places
        position = start
        for raw in re.split(r"([,;]| : )", text):
            part = " ".join(raw.split())
            if part and not re.fullmatch(r"[,;:.]", part):
                role = role_of(part)
                if role:
                    here = len(statements[-1].parts)
                    if bare_role_at is not None and here > bare_role_at and role not in statements[-1].roles:
                        statements[-1].unclear = True
                    bare_role_at = here
                    statements[-1].roles.add(role)
                elif not add(part, False):
                    cuts.append((position, position + len(raw)))
                    withheld.append(part)
            position += len(raw)

    kept, last = "", 0
    for start, end in sorted(cuts):
        kept += value[last:start]
        last = end
    kept += value[last:]
    if cuts:                                          # tidy only what a cut left behind
        kept = re.sub(r"\s*(?:([,;])\s*)+(?=[,;])", "", kept)
        kept = re.sub(r"^[\s,;]+|[\s,;]+$", "", kept)
    return [s for s in statements if s.parts or s.roles], kept.strip() or None, withheld


# --------------------------------------------------------------- gazetteer

@dataclass(frozen=True)
class Country:
    code: str
    label: str
    geoname_id: str
    european: bool


@dataclass(frozen=True)
class Point:
    id: str
    name: str
    latitude: float
    longitude: float
    feature_class: str
    feature_code: str
    admin1: str
    population: int = 0


class Names:
    """joconde_places.json, checked against the country labels exsitu uses."""

    def __init__(self, gazetteer, path=PLACES_FILE, labels_path=LABELS_FILE):
        table = json.loads(path.read_text(encoding="utf-8"))
        labels = {f["properties"]["id"]: f["properties"]["name"]
                  for f in json.loads(labels_path.read_text(encoding="utf-8"))["features"]}
        self.countries = {}
        extra = {code: label for label, code in EXTRA_CODES.items()}
        with (gazetteer / "countryInfo.txt").open(encoding="utf-8") as stream:
            for line in stream:
                f = line.rstrip("\r\n").split("\t")
                if line.startswith("#") or len(f) < 17:
                    continue
                iso3 = {"PS": "PSX", "XK": "KOS", "EH": "SAH", "SS": "SDS"}.get(f[0], f[1])
                label = extra.get(f[0]) or labels.get(iso3)
                if label:
                    self.countries[label] = Country(f[0], label, f[16], f[8] == "EU")
        self.countries["Korea"] = Country("KOREA", "Korea", KOREA[0], False)
        self.names, self.former, self.inside, self.broad = {}, {}, {}, {}
        for label, names in table["countries"].items():
            for name in names:
                self._put(self.names, name, self.countries[label])
        self.historical = {}
        for name, entry in table["former"].items():
            self._put(self.former, name, self.countries[entry["country"]])
            self.historical[fold(name)] = entry.get("historical_name")
        for label, names in table["inside"].items():
            for name in names:
                self._put(self.inside, name, self.countries[label])
        for label, names in table["broad"].items():
            for name in names:
                self._put(self.broad, name, label)
        self.recognised = {fold(name) for name in table["recognised"]}
        self.territorial = {fold(name) for name in table["territorial_review"]}
        # "country label: name" -> {"id", "label"?, "historical_name"?}
        self.places = {}
        for place, choice in table["places"].items():
            label, name = place.split(": ", 1)
            self.places[(self.countries[label].code, fold(name))] = choice
        self.not_matches = set()
        for place in table["not_matches"]:
            label, name = place.split(": ", 1)
            self.not_matches.add((self.countries[label].code, fold(name)))

    def _put(self, table, name, value):
        name = fold(name)
        if any(other.get(name, value) != value or (name in other and other is not table)
               for other in (self.names, self.former, self.inside, self.broad)):
            raise ValueError(f"{name} is listed twice in {PLACES_FILE.name}")
        table[name] = value

    def country(self, part):
        name = fold(part)
        return self.names.get(name) or self.former.get(name) or self.inside.get(name)

    def known(self, part):
        name = fold(part)
        return bool(self.country(part)) or name in self.broad or name in self.territorial or name in self.recognised or \
            any(name == place for _, place in self.places)


def lookup_names(part):
    """The full name, then the name after "île de", "région de"; islands stay islands."""
    name = fold(part)
    match = PREFIX.match(name)
    return [(name, False)] + ([(match[2], bool(match[1]))] if match else [])


def read_gazetteer(gazetteer, wanted, ids):
    """GeoNames rows whose name, ASCII name or alternate name equals a wanted (country, name)."""
    points = defaultdict(dict)
    by_id = {KOREA[0]: Point(KOREA[0], "Korea", KOREA[1], KOREA[2], "A", "PCLH", "")}
    by_country = defaultdict(set)
    for code, name in wanted:
        by_country[code].add(name)
    with ZipFile(gazetteer / "allcountries" / "allCountries.zip") as archive, archive.open("allCountries.txt") as stream:
        for line in stream:
            f = line.decode("utf-8").rstrip("\n").split("\t")
            names = by_country.get(f[8]) if f[6] == "P" or f[7] in REGIONS or f[7] in SITES else None
            if not names and f[0] not in ids:
                continue
            found = {fold(n) for n in (f[1], f[2], *f[3].split(",")) if n} & names if names else set()
            if not found and f[0] not in ids:
                continue
            point = Point(f[0], f[1], float(f[4]), float(f[5]), f[6], f[7], f[10], int(f[14] or 0))
            by_id[f[0]] = point
            for name in found:
                points[(f[8], name)][f[0]] = point
    return points, by_id


SITES = {"ANS", "RUIN", "HSTS"}
NOT_CURRENT = {"PPLH", "PPLQ", "PPLW", "PPLX"}
REGIONS = {"ADM1", "ADM2", "ADM3", "RGN", *ISLAND}


def usable(point):
    if point.feature_class == "P":
        return "settlement" if point.feature_code not in NOT_CURRENT else None
    if point.feature_code in SITES:
        return "settlement"
    return "region" if point.feature_code in REGIONS else None


def distance(a, b):
    return km((a.latitude, a.longitude), (b.latitude, b.longitude))


def match_part(part, country, names, points, by_id, region=None):
    """(level, point, choice, candidates) of one place name in one country.

    region is the first-level region the same path names: a village of that name in
    another region is another place.
    """
    admin1 = region.admin1 if region else None
    for name, island in lookup_names(part):
        choice = names.places.get((country.code, name))
        point = by_id[choice["id"]] if choice else None
        if point and not (region and usable(point) == "settlement" and distance(point, region) > 300):
            return usable(point) or "region", point, choice, []
        if (country.code, name) in names.not_matches:
            return None, None, {}, []
        found = [p for p in points.get((country.code, name), {}).values() if usable(p)]
        if island:
            found = [p for p in found if p.feature_code in ISLAND]
        if admin1:
            found = [p for p in found if p.admin1 == admin1 or p.feature_code in ISLAND]
        if len(found) > 1:
            towns = [p for p in found if usable(p) == "settlement"]
            # One town and the districts named after it are one place.
            if len(towns) == 1 and all(distance(towns[0], p) <= 25 for p in found):
                found = towns
        if len(found) == 1:
            return usable(found[0]), found[0], {}, []
        if found:
            return None, None, {}, found
    return None, None, {}, []


@dataclass
class Origin:
    country: Country | None = None
    parts: tuple = ()                   # place names below the country, broadest first
    broad: str | None = None
    issue: str | None = None
    review: str | None = None
    former: str | None = None
    uncertain: bool = False


def read_statement(statement, names):
    if any(fold(p) in names.territorial for p in statement.parts):
        return Origin(review="existing Palestine/Israel rules")
    found = {names.country(p) for p in statement.parts} - {None}
    if len(found) > 1:                  # "France, Martinique"; "Danemark, Groenland"
        found = {c for c in found if c.label not in PARENT_STATES} or found
    broad = [names.broad[fold(p)] for p in statement.parts if fold(p) in names.broad]
    broad = broad[-1] if broad else None
    if statement.unclear and len(found) != 1:
        return Origin(broad=broad, issue="unclear which place each qualifier belongs to")
    if len(found) > 1:
        return Origin(broad=broad, issue="several countries in one place path")
    if not found:
        return Origin(broad=broad, issue="region of several countries, or a name that fits several" if broad
                      else "no country recognised")
    country = next(iter(found))
    former = next((names.historical[fold(p)] for p in statement.parts if fold(p) in names.former), None)
    parts = tuple(p for p in statement.parts
                  if fold(p) not in names.names and fold(p) not in names.former and fold(p) not in names.broad)
    if statement.uncertain:
        return Origin(country, parts, former=former, uncertain=True)
    return Origin(country, parts, former=former)


def split_repeated(statement, names):
    """Two paths under one qualifier: "Chine, Jingdezhen, Chine, Canton"."""
    paths, seen = [[]], set()
    for part in statement.parts:
        if fold(part) in names.names and fold(part) in seen:
            paths.append([])
            seen = set()
        seen.add(fold(part))
        paths[-1].append(part)
    return [Statement(path, statement.roles, statement.uncertain, statement.unclear) for path in paths]


def read_field(statements, names):
    """The origins one field states: made or found, else unqualified, else the place of use.

    A place of collecting alone is not an origin: the record is indexed without a point.
    """
    placed = [s for s in statements if s.parts]
    if not placed:
        return []
    origin = [s for s in placed if s.roles & {"made", "found"}] or [s for s in placed if not s.roles] or \
        [s for s in placed if s.roles == {"use"}]
    if not origin:
        roles = set().union(*(s.roles for s in placed))
        return [Origin(issue="place of collecting only" if roles == {"collected"} else "other place role only")]
    return [read_statement(part, names) for s in origin for part in split_repeated(s, names)]


GENERIC_LABEL = re.compile(r"^(?:State of|Wilaya (?:du |de |d')|Prov[ií]ncia (?:de |du )|Province (?:du |de )|Provinsi|"
                           r"Département de) ?|(?: Province| Sheng| Shi| Chihō)$")


def label_of(point, level, choice, part):
    if choice.get("label"):
        return choice["label"]
    name = GENERIC_LABEL.sub("", point.name) if level == "region" else point.name
    return geonames_label(name, part)


@dataclass
class Resolution:
    level: str = "unresolved"
    country: Country | None = None
    point: Point | None = None
    label: str | None = None
    historical_name: str | None = None
    issue: str | None = None
    review: str | None = None
    unplaced: tuple = ()
    candidates: tuple = ()
    uncertain: bool = False


def resolve(origins, names, points, by_id):
    """One place for the origins of one field."""
    if not origins:
        return Resolution(issue="no place in the source")
    review = next((o.review for o in origins if o.review), None)
    if review:
        return Resolution(review=review)
    countries = {o.country for o in origins if o.country}
    issue = next((o.issue for o in origins if o.issue and not o.issue.startswith("region of")), None)
    if len(countries) > 1:
        return Resolution(issue="several countries of origin")
    if not countries:
        broad = next((o.broad for o in origins if o.broad), None)
        return Resolution(issue=issue or next(o.issue for o in origins), label=broad)
    country = next(iter(countries))
    if issue:
        return Resolution(country=country, issue=issue, label=country.label)

    results, unplaced, candidates = [], [], []
    for origin in origins:
        if not origin.country:
            continue
        region = None
        for part in origin.parts:       # a province in the path narrows the names below it
            _, point, _, _ = match_part(part, country, names, points, by_id)
            if point and point.feature_code == "ADM1":
                region = point
        for part in reversed(origin.parts):
            level, point, choice, found = match_part(part, country, names, points, by_id, region)
            if point:
                results.append((level, point, choice, part))
                break
            unplaced.append(part)
            candidates += found
    distinct = {r[1].id: r for r in results}
    if any(r[0] == "settlement" for r in results):    # "Chine, Jingdezhen" next to "Chine, Jiangxi"
        distinct = {k: r for k, r in distinct.items() if r[0] == "settlement"}
    former = next((o.former for o in origins if o.former), None)
    common = dict(country=country, uncertain=any(o.uncertain for o in origins), unplaced=tuple(dict.fromkeys(unplaced)), candidates=tuple(candidates))
    if len(distinct) == 1:
        level, point, choice, part = next(iter(distinct.values()))
        return Resolution(level, point=point, label=label_of(point, level, choice, part),
                          historical_name=choice.get("historical_name"), **common)
    if len(distinct) > 1:
        common["issue"] = "several places in one country"
    return Resolution("country", point=by_id.get(country.geoname_id), label=country.label,
                      historical_name=former, **common)


ORDER = {"settlement": 3, "region": 2, "country": 1, "unresolved": 0}


def combine(creation, find):
    """One origin of the two fields: (field name, resolution)."""
    made, found = ("Lieu_de_creation_utilisation", creation), ("Decouverte_collecte", find)
    if creation.country and find.country and not creation.review and not find.review:
        if creation.country != find.country:
            return made                     # an Egyptian amulet found in Arles: the place of making
        return max((made, found), key=lambda item: ORDER[item[1].level])
    if creation.country:
        return made
    if find.country:
        return found
    if creation.review or find.review:
        return made if creation.review else found
    if creation.issue == "no place in the source":
        return found
    return found if find.label and not creation.label else made


# ----------------------------------------------------------------- reviews

LOUVRE_FIELDS = ("Lieu_de_depot", "Localisation", "Statut_juridique", "Ancien_depot", "Numero_inventaire", "Commentaires")


def inventory_numbers(value):
    return [n for n in (re.sub(r"\([^()]*\)?", " ", part).strip(" :") for part in value.split(";")) if n]


def louvre_key(number):
    return re.sub(r"[^A-Z0-9]", "", re.sub(r"^LOUVRE\s*", "", number.upper()))


def louvre_index(path):
    index = defaultdict(list)
    for record in json.loads(path.read_text(encoding="utf-8")):
        for number in inventory_numbers(str(record.get("inventory_number") or "").replace(",", ";")):
            if re.search(r"\d", number):
                index[louvre_key(number)].append(record["source_link"])
    return index


def european_school(row):
    values = re.split(r"[;,]", row.get("Ecole_pays", ""))
    return any(re.sub(r"\s*\(.*", "", fold(v)) in EUROPEAN_SCHOOL for v in values)


def museums(rows):
    """Code_Museofile -> name, town and point. Names several museums share get their town."""
    names, points = defaultdict(Counter), defaultdict(Counter)
    for row in rows:
        code = row["Code_Museofile"]
        names[code][(" ".join(row["Nom_officiel_musee"].split()), row["Ville"].strip())] += 1
        if re.fullmatch(r"-?\d+(?:\.\d+)?, -?\d+(?:\.\d+)?", row.get("coordonnees", "")):
            points[code][tuple(map(float, row["coordonnees"].split(", ")))] += 1
    chosen = {code: counts.most_common(1)[0][0] for code, counts in names.items()}
    shared = Counter(fold(name) for name, _ in chosen.values())
    out = {}
    for code, (name, town) in chosen.items():
        label = name[0].upper() + name[1:]
        point = points[code].most_common(1)[0][0] if points[code] else (None, None)
        territory = OVERSEAS.get(town)
        out[code] = {
            "institution_name": f"{label}, {town}" if shared[fold(name)] > 1 else label,
            "institution_place": f"{town}, {territory or 'France'}",
            "institution_latitude": point[0], "institution_longitude": point[1],
            "institution_city_en": town, "institution_country_en": territory or "France",
        }
    return out


# --------------------------------------------------------------------- map

NOTE_TAG = "[joconde]"


def record_title(row, title_names):
    """The source title, for search and export. One that may name a person gives way to the artifact type."""
    for name in ("Titre", "Denomination", "Appellation"):
        text = ", ".join(part.strip() for part in (row.get(name) or "").split(";") if part.strip())
        if text and not (name == "Titre" and title_names):
            return text
    return None


def map_record(row, museum, place_field, place_name, res, withheld, roles, louvre, title_names=False):
    link = record_link(row["Reference"])
    notes = [f"origin from {place_field}"] if place_name else []
    if res.point and res.point.id.isdigit():
        notes.append(f"GeoNames {res.point.id} ({res.point.feature_code})")
    if res.uncertain:
        notes.append("marked uncertain in the source")
    if place_name and not roles:
        notes.append("the source does not say whether made, used, found or collected")
    if withheld:
        notes.append("source text cut from the place name (people, or not recognised as a place)")
    if res.unplaced:
        notes.append("more precise place not resolved")
    if res.issue:
        notes.append(res.issue)
    if louvre:
        notes.append("Louvre deposit: possible duplicate of a Louvre record")
    dates = row.get("Millesime_de_creation") or row.get("Periode_de_creation")
    ambiguous = res.level == "unresolved" or (res.issue is not None)
    return {
        "object_id": stable_object_id(link),
        "title": record_title(row, title_names),
        "img_url": None,
        "image_rights": None,
        "source_link": link,
        **museum,
        "inventory_number": next(iter(inventory_numbers(row["Numero_inventaire"])), None),
        "place_name": place_name,
        "place_name_normalized": f"{res.label}?" if res.uncertain and res.label else res.label,
        "historical_name": res.historical_name,
        "city_en": res.label if res.level == "settlement" else None,
        "country_en": res.country.label if res.country else None,
        "latitude": res.point.latitude if res.point else None,
        "longitude": res.point.longitude if res.point else None,
        "object_date": dates,
        "object_links": [{"link_text": link, "link_display": "Institution object page"}],
        "geocoder_source": "joconde" if res.point else None,
        "geocoding_status": "ambiguous" if ambiguous else "ok",
        "geocoding_notes": f"{NOTE_TAG} " + "; ".join([*notes, "not verified"]),
        "review_status": "pending" if ambiguous or louvre else None,
        "_place_level": res.level,
    }


def map_rows(rows, names, gazetteer, louvre=None):
    people = People(rows.values())
    parsed, wanted = {}, set()
    for ref, row in rows.items():
        if row["Code_Museofile"] == LOUVRE:
            continue
        both = {}
        for name in ("Lieu_de_creation_utilisation", "Decouverte_collecte"):
            statements, text, withheld = parse_places(row.get(name, ""), names.known, people,
                                                      find_field=name == "Decouverte_collecte")
            origins = read_field(statements, names)
            both[name] = (origins, text, withheld, statements)
            for origin in origins:
                if origin.country:
                    wanted |= {(origin.country.code, n) for p in origin.parts for n, _ in lookup_names(p)}
                    for part in withheld:       # places the find field names without a qualifier
                        wanted.add((origin.country.code, fold(part)))
        parsed[ref] = both
    ids = {c.geoname_id for c in names.countries.values()} | {c["id"] for c in names.places.values()}
    points, by_id = read_gazetteer(gazetteer, wanted, ids)
    missing = {c["id"] for c in names.places.values()} - set(by_id)
    if missing:
        raise ValueError(f"GeoNames ids not found: {sorted(missing)}")

    holders = museums(row for row in rows.values() if row["Code_Museofile"] != LOUVRE)
    out = {key: [] for key in ("objects", "flagged", "review_european", "review_origin",
                               "review_names", "louvre_overlap", "in_situ", "deposited_elsewhere")}
    stats, per_museum, unresolved = Counter(), defaultdict(Counter), Counter()
    for ref, row in rows.items():
        stats["rows in scope"] += 1
        if row["Code_Museofile"] == LOUVRE:
            stats["left out: musée du Louvre"] += 1
            continue
        both = parsed[ref]
        # A bare name in the find field is a place if it is the name of exactly one in the country.
        origins, text, withheld, statements = both["Decouverte_collecte"]
        if withheld and len(origins) == 1 and origins[0].country and not origins[0].issue:
            good = [p for p in withheld if not people.is_name(p)
                    and match_part(p, origins[0].country, names, points, by_id)[1]]
            if good:
                known = lambda p, good=set(good): names.known(p) or p.replace("?", " ").strip(" .[]#@") in good
                statements, text, withheld = parse_places(row["Decouverte_collecte"], known, people, find_field=True)
                both["Decouverte_collecte"] = (read_field(statements, names), text, withheld, statements)

        resolved = {name: resolve(value[0], names, points, by_id) for name, value in both.items()}
        place_field, res = combine(*resolved.values())
        _, text, withheld, statements = both[place_field]
        withheld = [part for value in both.values() for part in value[2]]
        cut = text != (row.get(place_field, "").strip() or None) or not text and bool(withheld)
        ref_info = {"reference": ref, "source_link": record_link(ref), "museum": holders[row["Code_Museofile"]]["institution_name"],
                    "inventory_number": row["Numero_inventaire"]}
        source = {name: row[name] for name in both if row.get(name)}      # local review files only

        title_names = bool(row.get("Titre")) and (people.in_text(row["Titre"]) or bool(TITLES.search(fold(row["Titre"]))))
        if withheld or title_names:
            out["review_names"].append({**ref_info, "place_text_withheld": withheld,
                                        "title_may_name_a_person": row["Titre"] if title_names else None})
        overlap = None
        if "louvre" in fold(" ".join(row.get(f, "") for f in LOUVRE_FIELDS)):
            numbers = [n for n in inventory_numbers(row["Numero_inventaire"]) if re.search(r"\d", n)]
            links = sorted({link for n in numbers for link in (louvre or {}).get(louvre_key(n), [])})
            overlap = {**ref_info, "status": row.get("Statut_juridique"), "deposit": row.get("Lieu_de_depot"),
                       "same_number_in_louvre_index": links if louvre is not None else None}
            out["louvre_overlap"].append(overlap)
            stats["mentions the Louvre"] += 1
            stats["mentions the Louvre, number in the Louvre index"] += bool(links)
        if row.get("Lieu_de_depot") and re.search(r"varsovie", fold(row["Lieu_de_depot"])):
            out["deposited_elsewhere"].append({**ref_info, "deposit": row["Lieu_de_depot"]})

        if european_school(row) or (res.country and res.country.european) or \
                (not res.country and res.label in ("Europe", "Balkans")):
            reason = "European school" if european_school(row) else "origin in Europe"
            out["review_european"].append({**ref_info, "reason": reason, "school": row.get("Ecole_pays"), **source})
            stats[f"held: {reason}"] += 1
            continue
        if res.review:
            out["review_origin"].append({**ref_info, "reason": res.review, **source})
            stats[f"held: {res.review}"] += 1
            continue
        museum = holders[row["Code_Museofile"]]
        if res.country and res.country.label == museum["institution_country_en"]:
            out["in_situ"].append({**ref_info, "country_en": res.country.label})
            stats["left out: museum in the territory of origin"] += 1
            continue
        record = map_record(row, museum, place_field, text, res, cut, any(s.roles for s in statements), overlap, title_names)
        out["objects"].append(record)
        stats["mapped"] += 1
        counts = per_museum[museum["institution_name"]]
        counts["records"] += 1
        counts[res.level] += 1
        counts["image"] += row["Presence_image"] == "oui"
        counts["with place text"] += bool(source)
        if res.level == "unresolved" or res.issue or res.unplaced:
            out["flagged"].append({**ref_info, "reason": res.issue or "more precise place not resolved",
                                   "place_name": text, "country_en": record["country_en"], "unplaced": res.unplaced,
                                   "candidates": [vars(c) for c in res.candidates]})
        if res.level == "unresolved" and source:
            unresolved[text or "(text withheld: may be a person's name)"] += 1
        for part in res.unplaced:
            stats["_unplaced"] += 1
            unresolved[f"{res.country.label}: {part}"] += 1
    return out, stats, per_museum, unresolved


def cmd_map(args):
    rows = load_rows(args.data_dir / "joconde_rows.jsonl")
    names = Names(args.gazetteer)
    louvre = louvre_index(args.louvre) if args.louvre else None
    out, stats, per_museum, unresolved = map_rows(rows, names, args.gazetteer, louvre)
    if any(record["img_url"] is not None for record in out["objects"]):
        raise ValueError("img_url must stay null")
    print("Counts")
    for name, count in stats.most_common():
        if not name.startswith("_"):
            print(f"  {count:>7,}  {name}")
    levels = Counter(r["_place_level"] for r in out["objects"])
    print("Place levels", dict(levels))
    print("Files", {name: len(value) for name, value in out.items()})
    print(f"Museums ({len(per_museum)}): records | with image | place text | settlement | region | country | unresolved")
    for name, c in sorted(per_museum.items(), key=lambda item: -item[1]["records"])[:args.top]:
        print("  " + " | ".join([name, *(f"{c[k]:,}" for k in ("records", "image", "with place text", "settlement",
                                                                  "region", "country", "unresolved"))]))
    print("Unresolved place values")
    for value, count in unresolved.most_common(args.unresolved):
        print(f"  {count:>6,}  {value}")
    if args.write:
        for name, value in out.items():
            write_json(args.data_dir / f"joconde_{name}.json", value)
        print(f"Wrote {len(out)} files to {args.data_dir}")
    else:
        print("Dry run: nothing written. Use --write for the local files.")


def write_json(path, value):
    scratch = path.with_suffix(path.suffix + ".tmp")
    scratch.write_text(json.dumps(value, ensure_ascii=False, indent=1, default=list) + "\n", encoding="utf-8")
    scratch.replace(path)


# ------------------------------------------------------- record pages (links)

BOT_CHECK = re.compile(r"cf-mitigated|/cdn-cgi/challenge-platform|cf-chl-|\b(?:g-recaptcha|h-captcha)\b|"
                       r"captcha-delivery|verify (?:that )?you are (?:a )?human|checking your browser|"
                       r"<title[^>]*>\s*(?:just a moment|access denied|attention required|request blocked)", re.I)


class StopFetch(Exception):
    """Stop the run; the cache keeps what was read."""


class SkipPage(Exception):
    """Leave one page out; a later run tries it again."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Client:
    def __init__(self, opener=None, sleep=time.sleep):
        self.opener = opener or build_opener(NoRedirect())
        self.sleep = sleep
        self.last = float("-inf")

    def get(self, url):
        """Retry network errors and 5xx. 403, 429 and bot checks stop at once."""
        for wait in (*RETRY_WAITS, None):
            try:
                return self.get_once(url)
            except SkipPage as exc:
                if wait is None:
                    raise
                print(f"  {exc}; retry in {wait} s", flush=True)
                self.sleep(wait)

    def get_once(self, url):
        delay = 1.0 - (time.monotonic() - self.last)
        if delay > 0:
            self.sleep(delay)
        self.last = time.monotonic()
        try:
            with self.opener.open(Request(url, headers=UA), timeout=60) as response:
                body = response.read().decode("utf-8", "replace")
        except HTTPError as exc:
            with exc:
                if exc.code in (404, 410):
                    return exc.code, ""
                if exc.code in (403, 429) or BOT_CHECK.search(exc.read(65536).decode("utf-8", "replace")):
                    raise StopFetch(f"HTTP {exc.code} or bot check at {url}") from exc
                if exc.code >= 500:
                    raise SkipPage(f"HTTP {exc.code} at {url}") from exc
                raise StopFetch(f"HTTP {exc.code} at {url}") from exc
        except (URLError, HTTPException, OSError) as exc:
            raise SkipPage(f"Request failed at {url}: {exc}") from exc
        if BOT_CHECK.search(body):
            raise StopFetch(f"Bot check at {url}")
        return 200, body


def page_lines(page):
    page = re.sub(r"<(script|style)\b.*?</\1>", "", page, flags=re.S | re.I)
    page = re.sub(r"</?(?:p|div|li|h\d|br|section|ul|dt|dd|dl)\b[^>]*>", "\n", page)
    lines = (" ".join(html.unescape(re.sub(r"<[^>]+>", " ", line)).split()) for line in page.split("\n"))
    return [line for line in lines if line]


def parse_page(page, reference):
    """The photo credit and the image links of one POP record page. No image is requested."""
    lines = page_lines(page)
    if "Référence de la notice" not in lines or reference not in lines:
        raise SkipPage(f"Not the record page of {reference}")
    credit = None
    if "Crédits photographiques" in lines:
        credit = lines[lines.index("Crédits photographiques") + 1]
    images = []
    for src in re.findall(r'<img\b[^>]*?\bsrc="([^"]+)"', page):
        src = html.unescape(src)
        if src.startswith("/_next/image"):            # POP's resizer around the published file
            src = parse_qs(urlsplit(src).query).get("url", [""])[0]
        if src.startswith("https://") and f"/joconde/{reference}/" in unquote(urlsplit(src).path):
            images.append(src)
    # Paris Musées records show the city's own file and its IIIF manifest.
    images += re.findall(r"https://apicollections\.parismusees\.paris\.fr/(?:iiif/\d+/manifest|"
                         r"sites/default/files/[^\s\"'\\<>&]+)", page)
    return {"credit": credit, "images": list(dict.fromkeys(images))}


OPEN_LICENCE = re.compile(r"\bcc[ -]?(?:0|by)\b|creative commons|domaine public|licence ouverte|etalab|libres? de droits?")
NON_COMMERCIAL = re.compile(r"\bcc[ -]?by[ -](?:nc|nd)|\bnc\b|non commercial")
RESTRICTION = re.compile(r"autorisation|tous droits reserves|droits? reserves?|reproduction interdite|\bnc\b|non commercial|"
                         r"\badagp\b|copyright reserve")


def rights_class(credit, protected=False):
    """open, restricted or nothing stated, and why.

    A bare © names a rights holder. POP's terms make reuse of images under third-party
    rights subject to prior authorisation, so it counts as restricted, with its own basis.
    A record with several credits is only open if every credit is.
    """
    if protected:
        return "restricted", "artist's work under copyright (Artiste_sous_droits)"
    kinds = []
    for part in (credit or "").split(";"):
        text = fold(part)
        if not text:
            continue
        if RESTRICTION.search(text) or NON_COMMERCIAL.search(text):
            kinds.append(("restricted", "restriction in the credit"))
        elif OPEN_LICENCE.search(text):
            kinds.append(("open", "open licence in the credit"))
        elif "©" in part or re.search(r"\(c\)|\bcopyright\b", text):
            kinds.append(("restricted", "© notice without conditions"))
        else:
            kinds.append(("nothing stated", "credit without conditions"))
    order = ["restriction in the credit", "© notice without conditions", "credit without conditions",
             "open licence in the credit"]
    return min(kinds, key=lambda kind: order.index(kind[1]), default=("nothing stated", "no credit"))


def pilot(rows, full=False):
    refs = sorted(ref for ref, row in rows.items()
                  if row["Presence_image"] == "oui" and row["Code_Museofile"] != LOUVRE)
    return refs if full else random.Random(SEED).sample(refs, min(PILOT_SIZE, len(refs)))


def sample_20(refs, rows):
    """20 records of the pilot, one per museum while that lasts."""
    order, seen = [], set()
    for ref in refs:
        if rows[ref]["Code_Museofile"] not in seen:
            seen.add(rows[ref]["Code_Museofile"])
            order.append(ref)
    return (order + [ref for ref in refs if ref not in order])[:20]


def read_cache(path, repair=False):
    entries = {}
    if not path.exists():
        return entries
    with path.open("rb+" if repair else "rb") as stream:
        while line := stream.readline():
            if not line.endswith(b"\n"):
                if repair:                            # a run stopped in the middle of a line
                    stream.seek(-len(line), 1)
                    stream.truncate()
                break
            entry = json.loads(line)
            entries[entry["reference"]] = entry
    return entries


def fetch(refs, path, client):
    cache = read_cache(path, repair=True)
    todo = [ref for ref in refs if ref not in cache]
    print(f"{len(refs):,} selected, {len(refs) - len(todo):,} cached, {len(todo):,} to read", flush=True)
    skipped = in_a_row = 0
    with path.open("a", encoding="utf-8") as stream:
        for index, ref in enumerate(todo, 1):
            url = record_link(ref)
            try:
                status, body = client.get(url)
                entry = parse_page(body, ref) if status == 200 else {}
            except SkipPage as exc:
                skipped += 1
                in_a_row += 1
                print(f"  skipped: {exc}", flush=True)
                if in_a_row == MAX_SKIPS_IN_A_ROW:
                    raise StopFetch(f"{in_a_row} pages in a row could not be read") from exc
                continue
            in_a_row = 0
            stream.write(json.dumps({"reference": ref, "record": url, "status": status, **entry}, ensure_ascii=False) + "\n")
            stream.flush()
            if index % 20 == 0 or index == len(todo):
                print(f"  {time.strftime('%H:%M:%S')} {index:,}/{len(todo):,}, {skipped} skipped", flush=True)


def cmd_fetch(args):
    rows = load_rows(args.data_dir / "joconde_rows.jsonl")
    fetch(pilot(rows, args.all), args.data_dir / "joconde_pages.jsonl", Client())


def cmd_images(args):
    rows = load_rows(args.data_dir / "joconde_rows.jsonl")
    cache = read_cache(args.data_dir / "joconde_pages.jsonl")
    classes, held = Counter(), []
    for ref, entry in cache.items():
        if entry["status"] != 200:
            classes[(f"HTTP {entry['status']}", "")] += 1
            continue
        kind, basis = rights_class(entry["credit"], "oui" in rows[ref].get("Artiste_sous_droits", ""))
        classes[(kind, basis)] += 1
        classes[("pages without an image link", "")] += not entry["images"]
        held.append({"reference": ref, "record": entry["record"], "images": entry["images"], "credit": entry["credit"],
                     "rights": kind, "basis": basis})
    path = args.data_dir / "joconde_images_held.jsonl"
    scratch = path.with_suffix(".tmp")
    scratch.write_text("".join(json.dumps(h, ensure_ascii=False) + "\n" for h in held), encoding="utf-8")
    scratch.replace(path)
    print(f"{len(cache):,} pages read; {len(held):,} entries in {path}")
    for (kind, basis), count in classes.most_common():
        print(f"  {count:>5,}  {kind}{': ' + basis if basis else ''}")
    print("Sample of 20")
    by_ref = {h["reference"]: h for h in held}
    for ref in sample_20([r for r in pilot(rows) if r in cache], rows):
        h, row = by_ref.get(ref), rows[ref]
        print(" | ".join([record_link(ref), row["Nom_officiel_musee"].strip(), row["Ville"], str(cache[ref]["status"]),
                          str(h and h["credit"]), h["rights"] if h else "", h["basis"] if h else "",
                          str(len(h["images"]) if h else 0)]))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data-dir", type=Path, default=DATA)
    commands = parser.add_subparsers(dest="command", required=True)
    rows_parser = commands.add_parser("rows", help="Stream the CSV once and keep the rows in scope")
    rows_parser.add_argument("--csv", type=Path, help="A local copy of the CSV instead of the download")
    rows_parser.set_defaults(run=cmd_rows)
    map_parser = commands.add_parser("map", help="Map the rows; a dry run unless --write")
    map_parser.add_argument("--write", action="store_true", help="Write the local JSON files (no database)")
    map_parser.add_argument("--gazetteer", type=Path, default=GAZETTEER)
    map_parser.add_argument("--louvre", type=Path, help="louvre_objects.json, to compare inventory numbers of deposits")
    map_parser.add_argument("--top", type=int, default=25)
    map_parser.add_argument("--unresolved", type=int, default=40)
    map_parser.set_defaults(run=cmd_map)
    fetch_parser = commands.add_parser("fetch", help="Read the record pages of the 200-record pilot")
    fetch_parser.add_argument("--all", action="store_true", help="All records with an image, after approval of the pilot")
    fetch_parser.set_defaults(run=cmd_fetch)
    commands.add_parser("images", help="Rights report and joconde_images_held.jsonl").set_defaults(run=cmd_images)
    args = parser.parse_args()
    args.data_dir.mkdir(parents=True, exist_ok=True)
    try:
        with (args.data_dir / "joconde.lock").open("a") as lock:
            if args.command in {"rows", "fetch"}:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            args.run(args)
    except BlockingIOError:
        parser.exit(1, "Another Joconde run is using this data directory.\n")
    except (StopFetch, OSError, ValueError) as exc:
        parser.exit(1, f"Joconde resolver stopped: {exc}\n")


if __name__ == "__main__":
    main()

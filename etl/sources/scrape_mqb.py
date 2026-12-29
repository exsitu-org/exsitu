#!/usr/bin/env python3
"""
scrape_mqb.py — musée du quai Branly – Jacques Chirac: its catalogue records as exsitu records.

Reads data/mqb/records.jsonl, the records as the museum's own collection site returns them, and
writes data/mqb/mqb_objects.json for import_mqb.py. No network access, no database.

Pictures: the museum asks for its permission before a picture is shown, so img_url is always null
and the picture field is never read into a record. An artifact shows as its inventory number.

Places: the thesaurus path, most precise name first ("Banani < Bandiagara (cercle) < Mopti
(région) < Mali < Afrique occidentale < Afrique").
  country   the broadest name in the path that is a present-day country
  place     from the most precise name up, the first that GeoNames holds exactly once inside that
            country and inside the regions the path names (no fuzzy names, no first pick)
  spot      a more precise name than the place found, in precise_place, on the place's point
  region    a path without a country ("Sahara") is the region of that name (region_points.py)
Several paths: a wider one gives way to a more precise one inside it. Paths that name different
places are all kept: the record is shown at each of them (museum_object_origins).

Left out: origin in Europe; casts; frames, stands and packaging; and in the department
"Mondialisation historique et contemporaine" the prints, paintings, medals and other European
works about the colonies.

Names of people (donors, collectors, makers) are not in the source file and not in the output.

Usage, from etl/:
  python3 sources/scrape_mqb.py              # dry run: counts and the names without a place
  python3 sources/scrape_mqb.py --write
"""
import argparse
import csv
import json
import pickle
import re
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from normalize.normalize_origin_points import un_country
from normalize.region_points import REGIONS
from sources.scrape_joconde import GENERIC_LABEL, Names, fold
from sources.scrape_wmw import km, label_of as geonames_label, stable_object_id

ETL = Path(__file__).resolve().parents[1]
DATA = ETL / "data" / "mqb"
GAZETTEER = ETL / "data" / "gazetteer"
TABLE = Path(__file__).with_name("mqb_places.json")
NOTE_TAG = "[mqb]"
MUSEUM = {
    "institution_name": "Musée du quai Branly – Jacques Chirac",
    "institution_place": "Paris, France",
    "institution_latitude": 48.8609, "institution_longitude": 2.2978,
    "institution_city_en": "Paris", "institution_country_en": "France",
}
EUROPEAN_WORKS = "Mondialisation historique et contemporaine"
WORKS = {"Arts graphiques", "Peinture", "Sculpture", "Médailles", "Monnaies", "Photographie", "Cartes et plans",
         "Album", "Affiche", "Archives", "Imprimé", "Recueil de planches", "Carte postale", "Cadre"}
NOT_ARTIFACTS = {"Moulage", "Cadre", "Appareil", "Socle", "Ancien conditionnement"}

# What the thesaurus says a name is, in brackets after it. The first list are units of
# administration, the second settlements, the third features with an English word of their own.
ADMIN = {"province", "etat", "region", "departement", "district", "prefecture", "gouvernorat", "kabupaten", "kapupaten",
         "regency", "municipio", "commune", "canton", "arrondissement", "comte", "county", "division", "subdivision",
         "subdistrict", "territory", "union territory", "territoire", "cercle", "region autonome", "province autonome",
         "district federal", "municipalite", "municipalite autonome", "ancienne province", "ancienne region", "region de",
         "region du", "region des", "region de l'", "federal capital territory", "capital metropolitan city", "delegacion de",
         "alcadia", "departamento", "distrito", "sous prefecture", "paroisse", "wilaya", "daira"}
TOWN = {"ville", "village", "localite", "capital city", "agglomeration", "oasis", "hameau", "bourg", "quartier"}
FEATURE = {"ile": "Island", "iles": "Islands", "archipel": "Archipelago", "lac": "Lake", "fleuve": "River", "riviere": "River",
           "baie": "Bay", "bay": "Bay", "monts": "Mountains", "mont": "Mount", "massif": "Massif", "vallee": "Valley",
           "grotte": "Cave", "detroit": "Strait", "mer": "Sea", "desert": "Desert", "plateau": "Plateau", "bassin": "Basin",
           "presqu'ile": "Peninsula", "peninsule": "Peninsula", "peninsula": "Peninsula", "plaine": "Plain", "golfe": "Gulf",
           "cap": "Cape", "cote": "Coast", "cimetiere": "Cemetery", "montagne": "Mountain", "montagnes": "Mountains",
           "delta": "Delta", "foret": "Forest", "col": "Pass", "lagune": "Lagoon", "canal": "Canal", "volcan": "Volcano"}
BRACKET = re.compile(r"\s*\(([^()]*)\)")
PREPOSITION = re.compile(r"[\s,]*\b(?:de la|de l'|des|du|de|d'|la|le|les|l')\s*$", re.I)
CARDINAL = {"septentrional": "Northern", "septentrionale": "Northern", "du nord": "Northern", "nord": "Northern",
            "meridional": "Southern", "meridionale": "Southern", "du sud": "Southern", "sud": "Southern",
            "oriental": "Eastern", "orientale": "Eastern", "de l'est": "Eastern", "est": "Eastern",
            "occidental": "Western", "occidentale": "Western", "de l'ouest": "Western", "ouest": "Western",
            "du nord ouest": "Northwestern", "nord ouest": "Northwestern", "du nord est": "Northeastern", "nord est": "Northeastern",
            "central": "Central", "centrale": "Central", "centre": "Central"}
EMPTY = {"?", "non localisable", "a localiser", "(non renseigne)", ""}
STRUCTURE = {"geographie physique et culturelle"}
GROUPS = {"petites iles de la sonde (aire)", "grandes iles de la sonde (aire)", "archipel californien"}

A_CODES = {"ADM1", "ADM2", "ADM3", "ADM4", "ADM5", "ADMD", "RGN", "ADM1H", "ADM2H", "TERR", "PRSH"}
ISLANDS = {"ISL", "ISLS", "ISLX", "ATOL"}
SITES = {"ANS", "RUIN", "HSTS"}
GONE = {"PPLH", "PPLQ", "PPLW"}
PHYSICAL = {"Lake": {"LK", "LKS", "LGN"}, "Bay": {"BAY", "BAYS"}, "Mountains": {"MTS"}, "Mount": {"MT", "PK", "VLC"}, "Massif": {"MTS", "MT"},
            "Mountain": {"MT", "PK"}, "Valley": {"VAL", "VALS"}, "Cave": {"CAVE"}, "Strait": {"STRT"}, "Desert": {"DSRT", "RGN"}, "Plateau": {"PLAT", "UPLD"},
            "Peninsula": {"PEN"}, "Plain": {"PLN"}, "Cape": {"CAPE"}, "Gulf": {"GULF"}, "Island": ISLANDS, "Islands": ISLANDS, "Archipelago": ISLANDS,
            "Lagoon": {"LGN", "LGNS"}, "Volcano": {"VLC", "MT"}, "Delta": {"DLTA"}, "Forest": {"FRST"}}
# One term of the thesaurus for two countries, and one that UN usage files elsewhere (METHODOLOGY).
BOTH = {"cote d'ivoire ghana": ("Côte d'Ivoire", "Ghana"), "confins algero marocains": ("Algérie", "Maroc"),
        "republique de crimee": ("Crimée < Ukraine < Europe orientale < Europe",)}
WANTED = A_CODES | ISLANDS | SITES | set().union(*PHYSICAL.values())


WIDE = {"RGN", "MTS", "DSRT", "VAL", "PLN", "PLAT", "UPLD", "FRST"}      # areas without a border


def as_list(value):
    return value if isinstance(value, list) else [value] if value else []


@dataclass(frozen=True)
class Name:
    """One name of a path: the name, what the thesaurus calls it, and how a label writes it."""
    raw: str
    bare: str
    kind: str | None      # "admin", "town" or an English feature word
    near: bool = False    # "(environs de)": the surroundings of a town

    @property
    def spot(self):
        if self.near:
            return f"near {self.bare}"
        if self.kind in (None, "admin", "town"):
            return self.bare
        if fold(self.kind) in fold(self.bare).split():
            return self.bare
        return f"{self.kind} {self.bare}" if self.kind in ("Lake", "Mount", "Cape") else f"{self.bare} {self.kind}"


@lru_cache(None)
def read_name(raw):
    bare = " ".join(BRACKET.sub(" ", raw).split()).strip(" ,")
    kind, near = None, False
    for note in BRACKET.findall(raw):
        for part in fold(note).split(","):
            part = part.strip()
            near |= part.startswith(("environs", "pres"))
            word = fold(PREPOSITION.sub("", part))
            article = re.search(r"\b(la|le|les|l')\s*$", part)
            if part in ADMIN or word in ADMIN:
                kind = kind or "admin"
            elif part in TOWN or word in TOWN:
                kind = kind or "town"
            elif word in FEATURE or word.split(" ")[0] in FEATURE:
                kind = kind if kind and kind != "admin" else FEATURE.get(word) or FEATURE[word.split(" ")[0]]
            elif article is None and part.startswith("site"):
                kind = kind or "site"
    m = re.match(r"(.+), (îles?|république.*|états.*|thu do|thanh pho)$", bare, re.I)   # "Salomon, îles"
    if m and fold(m[2]) in ("ile", "iles"):
        bare, kind = m[1], "Islands" if fold(m[2]) == "iles" else "Island"
    elif m and fold(m[2]) in ("thu do", "thanh pho"):
        bare = m[1]
    return Name(raw, bare, None if kind == "site" else kind, near)


def path_names(term_path):
    """Most precise first. A generic heading of the thesaurus is not a place."""
    parts = [p.strip() for p in (term_path or "").split(" < ")]
    return tuple(read_name(p) for i, p in enumerate(parts)
                 if fold(p) not in EMPTY and fold(p) not in STRUCTURE and not (i and fold(p) in GROUPS))


@dataclass(frozen=True)
class Point:
    id: str
    name: str
    latitude: float
    longitude: float
    cls: str
    code: str
    admin1: str
    admin2: str
    population: int = 0

    @property
    def settled(self):
        return self.cls == "P" or self.code in SITES


@dataclass(frozen=True)
class Place:
    level: str                       # settlement, area, country, region or unresolved
    country: str | None = None       # exsitu's country label, or the region's own name
    european: bool = False
    label: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    spot: str | None = None
    historical_name: str | None = None
    note: str | None = None
    code: str = ""
    admin1: str = ""
    missing: tuple = ()              # names below the place that GeoNames does not settle


def variants(name):
    """The name, without a French article or preposition, and with Saint written out."""
    n = fold(name)
    out = [n]
    for cut in (r"^(?:la|le|les|l'|el|los|las)\s*", r"^(?:ile|iles|archipel|province|region|vallee|lac|mont|monts|baie|oasis|cap)\s+(?:de la|de l'|des|du|de|d')?\s*"):
        short = re.sub(cut, "", n)
        if len(short) > 3 and short != n:
            out.append(short)
    return tuple(dict.fromkeys(out))


# How the languages of GeoNames write a feature's kind around its name: "Isla Santa Cruz", "Pulau Nias".
WRITTEN = {"Island": ("{} island", "isla {}", "ile {}", "ile de {}", "ile des {}", "ilha de {}", "pulau {}", "ilha {}", "isla de {}"),
           "Islands": ("{} islands", "islas {}", "iles {}", "iles de {}", "iles de la {}", "iles de l'{}", "ilhas {}", "kepulauan {}", "archipel des {}"),
           "Lake": ("lake {}", "{} lake", "lago {}", "lago de {}", "lac {}", "laguna {}", "laguna de {}"),
           "Archipelago": ("archipel {}", "archipel des {}", "archipel de {}", "archipielago {}", "{} archipelago"),
           "Bay": ("baie de {}", "baie d'{}", "bahia de {}", "bahia {}", "{} bay", "teluk {}"),
           "Mountains": ("monts {}", "{} mountains", "monts de {}"), "Mount": ("mont {}", "mount {}", "cerro {}", "gunung {}"),
           "Valley": ("vallee de {}", "valle de {}", "{} valley"), "Peninsula": ("presqu'ile de {}", "presqu'ile des {}", "{} peninsula", "peninsula de {}")}


def spellings(name):
    """Every form of a name that is looked up; the plain name first."""
    plain = variants(name.bare)
    return plain + tuple(form.format(plain[0]) for form in WRITTEN.get(name.kind, ()))


class Resolver:
    def __init__(self, gazetteer=GAZETTEER, table=TABLE, cache=None, used=None):
        t = json.loads(table.read_text(encoding="utf-8"))
        self.names = Names(gazetteer)
        self.countries = {}
        for n, c in {**self.names.names, **self.names.former}.items():
            self.countries[n] = c
        for label, names in t["countries"].items():
            for n in names:
                self.countries[fold(n)] = self.names.countries[label]
        self.inside_of = {fold(n): self.names.countries[label] for label, ns in t["inside"].items() for n in ns}
        with open(ETL / "normalize" / "country_points.tsv", encoding="utf-8") as f:       # one point a country (share_points.py)
            self.centres = {row["country"]: (float(row["latitude"]), float(row["longitude"])) for row in csv.DictReader(f, delimiter="\t")}
        self.region_points = {**REGIONS, **{k: (v["latitude"], v["longitude"], v["source"], v["country"])
                                            for k, v in t["region_points"].items()}}
        self.regions = {n: label for n, label in self.names.broad.items() if label in REGIONS}
        for label, names in t["regions"].items():
            if label not in self.region_points:
                raise ValueError(f"{label} is not in region_points.py")
            for n in names:
                self.regions[fold(n)] = label
                self.countries.pop(fold(n), None)
        for n in self.countries:
            self.regions.pop(n, None)
        self.places, self.no = {}, set()
        for key, choice in t["places"].items():
            label, name = key.split(": ", 1)
            self.places[(self.names.countries[label].code, fold(name))] = choice
        for key in t["not_matches"]:
            label, name = key.split(": ", 1)
            self.no.add((self.names.countries[label].code, fold(name)))
        self.labels = {fold(k): v for k, v in t["labels"].items()}
        self.words = {fold(k): v for k, v in t["words"].items()}
        self.renamed = t["geonames_labels"]
        self.wide = {fold(n) for n in t["skipped_when_inner"]}
        self.used = used_labels(used)
        self.gazetteer, self.cache = gazetteer, cache
        self.points, self.by_id = {}, {}

    # ---- the path

    def country_of(self, names):
        for i in range(len(names) - 1, -1, -1):
            c = self.countries.get(fold(names[i].bare)) or self.countries.get(fold(names[i].raw))
            if c:
                return i, c
            c = self.inside_of.get(fold(names[i].bare))
            if c:
                return i + 1, c                   # "Jérusalem" stands at the top of its path
        return None, None

    def load(self, paths):
        wanted = defaultdict(set)
        for path in paths:
            names = path_names(path)
            i, country = self.country_of(names)
            if country:
                for n in names[:i]:
                    wanted[country.code].update(spellings(n))
        ids = {c.geoname_id for c in self.names.countries.values()} | {p["id"] for table in (self.places, self.names.places) for p in table.values()}
        stamp = (sorted((k, sorted(v)) for k, v in wanted.items()), sorted(ids))
        if self.cache and self.cache.exists():
            saved, points, by_id = pickle.loads(self.cache.read_bytes())
            if saved == stamp:
                self.points, self.by_id = points, by_id
                return
        points, by_id = defaultdict(dict), {}
        with ZipFile(self.gazetteer / "allcountries" / "allCountries.zip") as z, z.open("allCountries.txt") as stream:
            for line in stream:
                f = line.decode("utf-8").rstrip("\n").split("\t")
                names = wanted.get(f[8]) if f[6] == "P" or f[7] in WANTED else None
                if not names and f[0] not in ids:
                    continue
                found = {fold(n) for n in (f[1], f[2], *f[3].split(",")) if n} & names if names else ()
                if not found and f[0] not in ids:
                    continue
                point = Point(f[0], f[1], float(f[4]), float(f[5]), f[6], f[7], f[10], f[11], int(f[14] or 0))
                by_id[f[0]] = point
                for n in found:
                    points[(f[8], n)][f[0]] = point
        self.points, self.by_id = dict(points), by_id
        if self.cache:
            self.cache.write_bytes(pickle.dumps((stamp, self.points, self.by_id)))

    # ---- one name in one country

    def find(self, name, country, within, inner):
        """(point, choice) for a name inside the units already found, or None.

        within: points of the broader names of the same path. inner: the name has names below it
        in this path, so it is an area rather than a town.
        """
        for n in (fold(name.raw), *spellings(name)):
            choice = self.places.get((country.code, n)) or self.names.places.get((country.code, n))
            if choice:
                point = self.by_id[choice["id"]]
                return (point, choice) if self.fits(name, point) else None
            if (country.code, n) in self.no:
                return None
            entries = [p for p in self.points.get((country.code, n), {}).values() if p.code not in GONE]
            one = self.pick(name, [p for p in entries if all(self.inside(p, w) for w in within)], inner)
            if not one and within:
                # Units change: a name that is alone in the whole country may lie just outside.
                one = self.pick(name, entries, inner)
                one = one if one and all(self.inside(one, w, changed=True) for w in within) else None
            if one:
                return one, {}
        return None

    @staticmethod
    def fits(name, point):
        """"Bali (rivière)" is not the province of Bali."""
        return name.kind not in ("River", "Sea", "Basin", "Coast", "Cemetery", "Pass", "Canal") or not point.settled

    def pick(self, name, found, inner):
        if name.kind in ("River", "Sea", "Basin", "Coast", "Cemetery", "Pass", "Canal"):
            return None                           # no one point stands for a river or a coast
        seat = [p for p in found if p.settled]
        if name.kind in PHYSICAL:
            return self.single([p for p in found if p.code in PHYSICAL[name.kind]])
        if name.kind == "town":
            return self.single(seat)
        if name.kind == "admin" or inner:
            areas = [p for p in found if p.code in A_CODES or p.code in ISLANDS]
            top = [p for p in areas if p.code == "ADM1"] or [p for p in areas if p.code == "ADM2"] or areas
            # A unit GeoNames no longer holds is drawn at its seat of the same name.
            return self.single(top) or self.single([p for p in seat if p.population or name.kind != "admin"])
        province = [p for p in found if p.code == "ADM1"]
        if province and not any(p.population >= 15000 or p.code.startswith("PPLA") for p in seat):
            return self.single(province)              # "Petén": the department, not a hamlet of that name
        return self.single(seat) or (None if seat else
               self.single([p for p in found if p.code in A_CODES | ISLANDS] or found))

    @staticmethod
    def inside(point, unit, changed=False):
        named = point.admin1 not in ("", "00")
        if unit.code == "ADM1" and named and not changed:
            return point.admin1 == unit.admin1
        if unit.code == "ADM2" and named and point.admin2 and not changed:
            return point.admin1 == unit.admin1 and point.admin2 == unit.admin2
        reach = 60 if unit.settled else 150 if unit.code in {"ADM2", "ADM3", "ADM4"} else 400
        return km((point.latitude, point.longitude), (unit.latitude, unit.longitude)) <= reach

    @staticmethod
    def single(found):
        """The one place these points are: entries of one place lie together; the seat of a unit or a
        town of 15,000 people stands out only where every other entry is a hamlet of unknown size."""
        if not found:
            return None
        best = max(found, key=lambda p: (p.code != "PPLX", p.population, p.code.startswith("PPLA"), p.code == "PPLC"))
        far = [p for p in found if km((p.latitude, p.longitude), (best.latitude, best.longitude)) > 15]
        if not far:
            return best
        if best.population >= 15000 and all(p.population * 20 < best.population for p in far):
            return best
        return None

    # ---- one path

    @lru_cache(None)
    def resolve(self, path):
        names = path_names(path)
        if not names:
            return Place("unresolved", note="the museum gives no place")
        i, country = self.country_of(names)
        if not country:
            for n in names:
                label = self.regions.get(fold(n.bare)) or self.regions.get(fold(n.raw))
                if label:
                    lat, lon, _, inside = self.region_points[label]
                    below = [x for x in names[:names.index(n)]]
                    return Place("region", inside or label, fold(names[-1].bare) == "europe", label, lat, lon,
                                 spot=self.spot(below[0]) if below else None, missing=tuple(x.raw for x in below))
            return Place("unresolved", note="no present-day country named", missing=(names[0].raw,))
        european = fold(names[-1].bare) == "europe"
        within, hits = [], {}
        for k in range(i - 1, -1, -1):             # from the country down: each unit narrows the next
            hit = self.find(names[k], country, within, inner=k > 0)
            if hit:
                hits[k] = hit
                if hit[0].code not in WIDE and fold(names[k].bare) not in self.wide:
                    within.append(hit[0])
        former = self.names.historical.get(fold(names[i].bare)) if i < len(names) else None
        if not hits:
            c = self.by_id[country.geoname_id]
            return Place("country", country.label, european, country.label, *self.centres.get(country.label, (c.latitude, c.longitude)),
                         spot=self.spot(names[0]) if i else None, historical_name=former, missing=tuple(n.raw for n in names[:i]))
        k = min(hits)
        point, choice = hits[k]
        label = choice.get("label") or self.label(point, names[k], country)
        un = un_country(point.latitude, point.longitude, country.label, label)       # Palestine, Kashmir
        return Place("settlement" if point.settled else "area", un[1] if un and un[0] == "country" else country.label, european, label,
                     point.latitude, point.longitude, spot=self.spot(names[0]) if k else None,
                     historical_name=choice.get("historical_name"),
                     note=f"GeoNames {point.id} ({point.code})", code=point.code, admin1=point.admin1, missing=tuple(n.raw for n in names[:k]))

    def label(self, point, name, country):
        """GeoNames' name without the word for the unit, or the label exsitu already uses there."""
        label = self.renamed.get(point.name) or geonames_label(point.name, name.bare)
        if not point.settled:
            label = unit_name(label)
        plain = re.sub(r"^(?:Isla|Île(?: de| des)?|Pulau|Lago(?: de)?|Danau|Teluk|Bahía(?: de)?|Cerro) | (?:Islands?|Atoll|County|District)$", "", label)
        for form in (label, plain, name.bare):
            for used, lat, lon in self.used.get((country.label, fold(form)), ()):
                if km((lat, lon), (point.latitude, point.longitude)) <= (25 if point.settled else 150):
                    return used
        m = re.match(r"(Isla|Île|Pulau|Lago de|Lago|Danau|Teluk|Bahía de|Bahía) (.+)", label)
        if m:
            word = {"Lago de": "Lake", "Lago": "Lake", "Danau": "Lake"}.get(m[1])
            label = f"{word} {m[2]}" if word else f"{m[2]} {'Bay' if m[1] in ('Teluk', 'Bahía', 'Bahía de') else 'Island'}"
        return label

    def spot(self, name):
        """The museum's more precise name, with its French words in English."""
        text = self.labels.get(fold(name.bare))
        if not text:
            text = self.english(name.bare)
            if text == name.bare:
                text = name.spot
        elif name.kind in FEATURE.values() and fold(name.kind) not in fold(text).split() and text != name.kind:
            text = Name(name.raw, text, name.kind).spot
        return f"near {text}" if name.near and not text.startswith("near ") else text

    def english(self, bare):
        word = lambda w: self.words.get(fold(w), w)
        for pattern, form in FRENCH:
            m = re.fullmatch(pattern, bare, re.I)
            if m:
                return form.format(*(word(g) for g in m.groups()))
        plain = fold(bare)
        for side in sorted(CARDINAL, key=len, reverse=True):          # "Inde du Sud": Southern India
            base = plain[:-len(side) - 1]
            if plain.endswith(" " + side) and base in self.words:
                return f"{CARDINAL[side]} {self.words[base]}"
        return self.words.get(plain, bare)


FRENCH = [
    (r"Haut(?:e|es)?[ -](?:rio )?(.+)", "Upper {0}"), (r"Bas(?:se)?[ -](?:rio )?(?!sin)(.+)", "Lower {0}"),
    (r"Moyen(?:ne)?[ -](?:rio )?(.+)", "Middle {0}"),
    (r"Tumulus (?:de |du |d')(.+)", "{0} tumulus"), (r"Mission (?:de )(.+)", "{0} mission"),
    (r"Environs (?:de |d')(.+)", "near {0}"), (r"Pays (?:d')?(.+)", "{0} country"), (r"région (?:de |du |d')?(.+)", "{0} region"),
    (r"Grottes? (?:de |du |des |d')(.+)", "{0} Cave"),
]
UNIT = re.compile(
    r"^(?:Provincia (?:de la|de los|del|de|)|Province (?:of|du|de la|de)|Provinsi|Région (?:de la|des|du|de|d')|Región (?:de la|del|de)|"
    r"Gouvernorat (?:de la|de|du)|Préfecture (?:de la|de|du)|Wilaya (?:de|d')|Cercle de|Kecamatan|Khouèng|Muang|Gobolka|Departamento (?:de la|del|de|)|Département (?:de la|du|de)|Estado(?: de)?|Distrikt|Distrito (?:Capital )?(?:de)?|"
    r"Wilayat-e|Velāyat-e|Ostān-e|Municipio de|Kabupaten|Kelurahan|Changwat|Amphoe|Caza de|Union Territory of|State of|Tỉnh|Respublika|Republic of|la|Massif de l’) ?(?=[A-ZÀ-ÝḨ‘'])|"
    r"(?: (?:Region|Governorate|Department|Division|Zone|Municipality|Cercle|Autonomous Region|State|Province|Oblast|Kommunia|Kabas|kabas|"
    r"Zhuang Autonomous Region|Uyghur Autonomous Region|Wilaya|Xian|Gezu Zizhixian|Avtonomnyy Okrug|Shi)|-ken|-fu)$")
FIXED = {"Tibet Autonomous Region": "Tibet", "Xinjiang Uyghur Autonomous Region": "Xinjiang", "Guangxi Zhuang Autonomous Region": "Guangxi",
         "Governorate Number One": "Aden", "Chuvashskaya Respublika": "Chuvashia", "Udmurtskaya Respublika": "Udmurtia",
         "Respublika Mordoviya": "Mordovia", "Chukotskiy Avtonomnyy Okrug": "Chukotka", "Stanovoy Khrebet": "Stanovoy Mountains",
         "Veracruz-Llave": "Veracruz", "Ciudad de México": "Mexico City", "Razavi Khorasan": "Razavi Khorasan", "la Ngounié": "Ngounié",
         "tiaret kabas": "Tiaret", "Mountain": "Mountain Province", "Mountain Province": "Mountain Province", "Al Quds": "Jerusalem",
         "Northern Province": "Northern Province", "Central Province": "Central Province", "Eastern Province": "Eastern Province",
         "Delta State": "Delta State", "Cross River State": "Cross River State", "Central Region": "Central Region", "Kié": "Isle of Pines"}


def unit_name(name):
    if name in FIXED:
        return FIXED[name]
    # "South Region", "Eastern Province": the unit's word is the name.
    if re.fullmatch(r"(?:North|South|East|West|Central|Centre|Northern|Southern|Eastern|Western|Upper|Lower|Far North|Far-North|North-West|South-West|Northwest|Southwest)(?: \w+)?", name):
        return name
    return UNIT.sub("", UNIT.sub("", name)).strip() or name


@lru_cache(None)
def used_labels(path):
    """{(country, folded label): [(label, latitude, longitude)]} of the labels exsitu already shows.

    A tab-separated export: country, label, latitude, longitude, records. The commonest spelling first.
    """
    out = defaultdict(list)
    if path and path.exists():
        rows = [line.rstrip("\n").split("\t") for line in path.open(encoding="utf-8")]
        for country, label, lat, lon, n in sorted((r for r in rows if len(r) == 5), key=lambda r: -int(r[4])):
            out[(country, fold(label))].append((label, float(lat), float(lon)))
    return out


# ---------------------------------------------------------------- records

def choose(places):
    """The distinct places of a record. A wider place gives way to one inside it."""
    known = [p for p in places if p.level != "unresolved"]
    exact = [p for p in known if p.level != "region"]
    known = exact or known                       # "Patagonia" next to a cave in Chile
    out = {}
    for p in known:
        old = out.get((p.country, p.label))
        if not old or (p.spot and not old.spot):
            out[(p.country, p.label)] = p
    order = {"settlement": 3, "area": 2, "country": 1, "region": 0}
    kept = []
    for p in out.values():
        def covers(q):
            if q is p or q.country != p.country or p.level == "settlement":
                return False
            if p.level == "country":
                return q.level != "country"
            far = km((p.latitude, p.longitude), (q.latitude, q.longitude))
            if q.level == "country":
                return False
            if p.code in WIDE and q.code not in WIDE:            # mountains, a desert
                return far <= 600
            if p.code == "ADM1" and q.code != "ADM1" and q.code not in WIDE and q.admin1 == p.admin1:
                return True
            return order[q.level] > order[p.level] and far <= 300
        if not any(covers(q) for q in out.values()):
            kept.append(p)
    return kept


def title_of(record):
    out = []
    for t in as_list(record.get("Title")):
        text = " ".join((t.get("Title") or "").split())
        if text and text not in out:
            out.append(text)
    return ", ".join(out) or None


def year(text):
    m = re.search(r"-?\d+", str(text or ""))
    return int(m[0]) if m else None


def acquisition(record):
    m = re.search(r"(\d{4})\s*$", (record.get("ObjAccession") or {}).get("InitDate") or "")
    return int(m[1]) if m and 1500 < int(m[1]) <= 2026 else None


def record_link(number):
    return ("https://collections.quaibranly.fr/?action=search&field=/Record/ObjectNumber&label="
            f"{quote('N° de gestion')}&value={quote(f'[{number}]', safe='')}")


def term_paths(record):
    paths = [t.get("TermPath") for t in as_list(record.get("Toponyme")) if t.get("TermPath")]
    if not paths:
        paths = [t.get("Term") if isinstance(t, dict) else t for t in as_list(record.get("Country"))]
        for t in as_list((record.get("Country") or {}).get("Term") if isinstance(record.get("Country"), dict) else None):
            paths = as_list((record["Country"])["Term"])
            break
    paths = list(dict.fromkeys(q for p in paths if p for q in BOTH.get(fold(p.split(" < ")[0]), (p,))))
    return [p for p in paths if not any(q != p and q.endswith(" < " + p) for q in paths)]


def left_out(record):
    if record["Classification"] in NOT_ARTIFACTS:
        return "cast, frame, stand or packaging"
    if record["Department"] == EUROPEAN_WORKS and record["Classification"] in WORKS:
        return "European work about the colonies"
    if record["Department"] == EUROPEAN_WORKS and not term_paths(record):
        return "European work about the colonies"
    return None


def map_record(record, resolver):
    """(exsitu record, None) or (None, reason it is left out)."""
    reason = left_out(record)
    if reason:
        return None, reason
    paths = term_paths(record)
    places = [resolver.resolve(p) for p in paths]
    if places and all(p.european for p in places if p.level != "unresolved") and any(p.european for p in places):
        return None, "origin in Europe"
    chosen = choose([p for p in places if not p.european])
    link = record_link(record["ObjectNumber"])
    raw = " ; ".join(p for p in paths if fold(p) not in EMPTY) or None
    first = chosen[0] if len(chosen) == 1 else None
    notes = []
    if first and first.note:
        notes.append(first.note)
    if first and first.missing:
        notes.append("more precise place not resolved")
    if len(chosen) > 1:
        notes.append("the museum names several places: shown at " + " and ".join(p.label for p in chosen))
    if not chosen:
        notes.append(next((p.note for p in places if p.note), "the museum gives no place"))
    start, end = year(record.get("DateBegin")), year(record.get("DateEnd"))
    if start is not None and end is not None and start > end:
        start = end = None
    acquired = acquisition(record)
    same = {p.country for p in chosen}
    return {
        "object_id": stable_object_id(link),
        "title": title_of(record),
        "img_url": None, "image_rights": None,
        "source_link": link, **MUSEUM,
        "inventory_number": record["ObjectNumber"],
        "place_name": raw,
        "place_name_normalized": first.label if first else None,
        "country_en": first.country if first else next(iter(same)) if len(same) == 1 else None,
        "city_en": first.label if first and first.level == "settlement" else None,
        "precise_place": first.spot if first else None,
        "historical_name": first.historical_name if first else None,
        "latitude": first.latitude if first else None, "longitude": first.longitude if first else None,
        "geocoder_source": "mqb" if first else None,
        "geocoding_status": "ok" if first else "ambiguous",
        "geocoding_notes": f"{NOTE_TAG} " + "; ".join([*notes, "desk review, not verified"]),
        "review_status": None,
        "object_date": (record.get("Dated") or "").strip()[:255] or None,
        "time": [{"time_name": record.get("Dated"), "time_start": start, "time_end": end}] if start is not None or end is not None else [],
        "acquisition_year": acquired,
        "_origins": [{"label": p.label, "country_en": p.country, "latitude": p.latitude, "longitude": p.longitude}
                     for p in chosen] if len(chosen) > 1 else [],
        "_level": first.level if first else "several" if chosen else "unresolved",
    }, None


def read_records(path):
    records = {}
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            for r in json.loads(line)["records"]:
                records[r["ObjectNumber"]] = r
    return records


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--data-dir", type=Path, default=DATA)
    ap.add_argument("--top", type=int, default=60)
    args = ap.parse_args()
    records = read_records(args.data_dir / "records.jsonl")
    resolver = Resolver(cache=args.data_dir / "points.pickle", used=args.data_dir / "labels.tsv")
    resolver.load({p for r in records.values() for p in term_paths(r)})
    out, reasons, levels, missing = [], Counter(), Counter(), Counter()
    for r in records.values():
        mapped, reason = map_record(r, resolver)
        if reason:
            reasons[reason] += 1
            continue
        out.append(mapped)
        levels[mapped["_level"]] += 1
        for p in term_paths(r):
            place = resolver.resolve(p)
            if place.missing or place.level == "unresolved":
                missing[(place.level, p)] += 1
    out.sort(key=lambda r: r["inventory_number"])
    ids = Counter(r["object_id"] for r in out)
    if max(ids.values()) > 1:
        raise SystemExit("two records share an object_id")
    print(f"{len(records):,} records, {len(out):,} mapped")
    for name, n in reasons.most_common():
        print(f"  {n:>8,}  left out: {name}")
    for name, n in levels.most_common():
        print(f"  {n:>8,}  {name}")
    print(f"  {sum(r['precise_place'] is not None for r in out):>8,}  with a spot")
    print("Names without a place of their own (level reached, path)")
    for (level, p), n in missing.most_common(args.top):
        print(f"  {n:>6,}  {level:<10} {p}")
    if args.write:
        target = args.data_dir / "mqb_objects.json"
        target.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
        print(f"Wrote {target}")


if __name__ == "__main__":
    main()

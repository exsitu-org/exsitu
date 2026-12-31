#!/usr/bin/env python3
"""
fill_makers.py — Who made an artifact, where the museum names somebody.

Reads the museums' records already fetched for the import; nothing is downloaded. Only roles of
making count, and only persons: "Kuba artist" or "Dogon blacksmith" is a culture and a trade, not a name.
Owners, donors, publishers, patrons, sitters and people a record is about are left out,
and so are "Unidentified", "Style of …", "Formerly attributed to …" and "After …". The museum's
own words are kept, "Attributed to" included, written as "Name (details)".

    python3 sources/fill_makers.py --cma cma_pages.jsonl --smithsonian DIR --met MetObjects.csv   # dry run
    python3 sources/fill_makers.py --cma … --smithsonian DIR --apply --backup FILE.json
"""

import argparse
import csv
import glob
import json
import os
import re
import unicodedata
from pathlib import Path
from urllib.parse import quote
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
from audit.audit_places import get_conn

CMA = {None, "artist", "photographer", "painter", "maker", "designer", "weaver", "sewist", "sculptor", "calligrapher",
       "calligraphy by", "silverwork by", "manufacturer", "printer", "printed by", "written and illustrated by"}
SMITHSONIAN = {
    "nmaahc": {"Created by", "Photograph by", "Manufactured by", "Designed by", "Printed by", "Written by"},
    "chndm": {"Artist", "Embroiderer", "Maker", "Print Maker", "Manufacturer", "Designer", "Painter", "Attributed to"},
    "fsg": {"Artist", "Calligrapher"},
}
NOBODY = re.compile(r"^\W*(?:[\w ,]+ by )?(unknown|(?:artist|photographer|maker|designer)s? un(?:known|identified)|unidentified|anonym(?:ous|e)?|undetermined|not recorded)\b", re.I)
# The museum names whom the work resembles, not who made it.
NOT_BY = re.compile(r"^\W*(formerly|originally attributed|first generation after|(false )?(seal|signature) of|(in the )?(style|manner) of|after|cop(y|ies) (of|after)|imitat|influenced|based on|forgery|falsely|spurious)\b|\bcopy (of|after)\b", re.I)
ADDED = re.compile(r"\b(colophon|frontispiece|inscription)\b", re.I)  # written on the work later, by others


# A trade, group or school where a person's name would be, looked for in the name without its details.
GROUP = re.compile(r"\b(artists?|artitsts?|artisans?|blacksmiths?|numu|casters?|weavers?|embroiderers?|carvers?|schools?|"
                   r"cooperative|association|manufactory|gallery|initiate|donso|maabo|däbtära|tchakey|mpihanjaka)\b(?! [A-Z]\b)", re.I)


def join(names):
    names = [" ".join(n.split()) for n in names if n and n.strip()]
    names = [n for n in names if not GROUP.search(re.sub(r"^(school|studio) of ", "", re.sub(r"\([^)]*\)", "", n), flags=re.I))]
    return "; ".join(dict.fromkeys(n for n in names if not NOBODY.match(n) and not ADDED.search(n) and not NOT_BY.search(n))) or None


def cleveland(path):
    for line in open(path, encoding="utf-8"):
        page = json.loads(line)
        for r in page.get("data") or page.get("records") or [page]:
            maker = join(c.get("description") for c in r.get("creators") or [] if c.get("role") in CMA)
            if maker:
                yield "The Cleveland Museum of Art", r["url"], maker


def details(text):
    """ "Edgar Littée, French, 1866 - 1931" -> "Edgar Littée (French, 1866 - 1931)" """
    name, comma, rest = text.partition(", ")
    return f"{name} ({rest})" if comma and "(" not in text else text


MET = {"Artist", "Maker", "Calligrapher", "Photographer", "Workshop director", "Designer", "Illuminator", "Manufacturer", "Printer"}
MET_FIELDS = ("Artist Role", "Artist Prefix", "Artist Display Name", "Artist Display Bio", "Artist Suffix")


def met(path):
    """ The Met's open data file, https://github.com/metmuseum/openaccess (CC0). """
    csv.field_size_limit(10 ** 9)
    with open(path, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            names = []
            for role, prefix, name, bio, suffix in zip(*[[v.strip() for v in r[k].split("|")] for k in MET_FIELDS]):
                if role not in MET or not name or prefix.lower().startswith("commissioned"):
                    continue
                if re.search(r"commissioned|overseen", suffix, re.I):  # names a patron, not a maker
                    suffix = ""
                bio = re.sub(r"^\((.*)\)$", r"\1", bio)
                known = name + (f" ({bio})" if bio else "")
                names.append(" ".join(p for p in (prefix, known) if p) + (suffix if suffix[:1] == "," else f" {suffix}" if suffix else ""))
            if join(names):
                yield "The Metropolitan Museum of Art", f"https://www.metmuseum.org/art/collection/search/{r['Object ID']}", join(names)


def chicago(path):
    """ The Art Institute's API (CC0), one record per line: "Antanas Sutkus\\nLithuanian, born 1939".
    "Moche\\nNorth coast, Peru" has the same form, so what follows the name must begin with a
    nationality ("Lithuanian", and not a place of the collection such as "Iran") or be years. """
    with open(path, encoding="utf-8") as f:
        records = {r["id"]: r for r in (json.loads(line) for line in f if line.strip())}
    places = {w.lower() for r in records.values() for w in re.findall(r"\w+", r.get("place_of_origin") or "")}
    one_line = re.compile(r"^([^()]+(?: \([^()]+\))?) ?\(([^()]+(?:\([^()]*\)[^()]*)*)\)$")
    other = re.compile(r"\b(after|inspired by|published|publisher|printed|copied|written|edited|commissioned|silkscreen|unknown|unidentified)\b", re.I)

    def nationality(text):
        m = re.match(r"\(?(?:(?:South|North) )?([^\W\d_]+)(.*)", text)
        return bool(m) and (m[1].lower() not in places or m[1].endswith(("ian", "ican"))) \
            and bool(re.search(r"(an|ese|ish|ch|i|é|eek|iss|tine|ot|elsh|zech|lovak|lav)$", m[1])) \
            and (not m[2].strip(" );") or bool(re.search(r"\d|unknown", m[2])))

    def is_place(line):
        first = line.split(",")[0].lower()
        words = re.findall(r"\w+", re.sub(r"\([^)]*\)", "", line).lower())
        return "," in line and first in places or bool(words) and all(w in places for w in words)

    def about(text):
        return nationality(text) or bool(re.search(r"\d{4}\s?[-–]\s?\d{4}\)?$", text)) or bool(re.match(r"\(?((born|active|b\.|c\.) ?)*\d{4}", text, re.I))

    for key, record in records.items():
        text = [" ".join(x.split()) for x in (record.get("artist_display") or "").split("\n") if x.strip()]
        names, skip = [], False
        for n, line in enumerate(text):
            m = one_line.match(line)
            pair = not (m and about(m[2])) and n + 1 < len(text) and about(text[n + 1])
            if skip:
                skip = False
                continue
            skip = pair
            if line.startswith("(") or is_place(line) or other.search(m[1] if m and not pair else line) or re.fullmatch(r"[^\W\d_]+", line) and nationality(line) and not pair:
                continue
            if m and about(m[2]):
                names.append(line)
            elif pair:
                what = text[n + 1]
                names.append(f"{line} ({what[1:-1] if what[0] == '(' and what[-1] == ')' else what})")
        if join(names):
            yield "Art Institute of Chicago", f"https://www.artic.edu/artworks/{key}", join(names)


LOUVRE_LINK = {"": "", "?": "", "Participation": "", "Attribué à": "Attributed to ", "attribué à": "Attributed to ", "Attribuable à": "Attributed to ",
               "Atelier de": "Workshop of ", "Et atelier de": "Workshop of ", "Cercle, milieu, entourage de": "Circle of ", "Suite de, suiveur de": "Follower of "}
# Labels that hold a workshop, group or class of vases, a school or nobody, in the Louvre's French.
LOUVRE_GROUP = re.compile(r"^(anonym|inconnu|antique|d['’]après|ateliers?|groupe|classe|manière|suiveurs?|près d|proche|connecté|associé|cycle|école|ecole|timbres|briques|figlin|style|fabrique|potiers? ind|peintres? ind)", re.I)


def louvre(path):
    """ The Louvre's record JSON. Only current attributions; "École de Italie" names a place. """
    makers, schools, names = {}, Counter(), Counter()
    with open(path, encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            kept = []
            for c in (row.get("record") or {}).get("creator") or []:
                link, label = (c.get("linkType") or "").strip(), " ".join((c.get("label") or "").split())
                names[label] += 1
                schools[label] += link.startswith("École")
                doubt = link.endswith("?")
                link = link.rstrip(" ?") if link != "?" else "?"
                if (c.get("attributionLevel") or "") in ("", "Attribution actuelle") and link in LOUVRE_LINK and label \
                        and not LOUVRE_GROUP.match(label) and not re.search(r"ecrivain|restaurateur", c.get("creatorRole") or "", re.I):
                    kept.append((LOUVRE_LINK[link], label, doubt))
            if kept:
                makers[row["ark"]] = kept
    places = {label for label, n in schools.items() if n * 2 > names[label] or n * 50 > names[label] and "," not in label}
    first = {p for p in places if " " not in p} | {"Pays", "Anciens", "Chine", "Japon", "Belgique"}
    for ark, kept in makers.items():
        maker = join(prefix + label + (" (?)" if doubt else "") for prefix, label, doubt in kept
                     if label not in places and re.split(r"[ ,]", label)[0] not in first)
        if maker:
            yield "Musée du Louvre", ark, maker


def penn(path):
    """ The Penn Museum's open data file. """
    csv.field_size_limit(10 ** 9)
    with open(path, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            if re.search(r"\bcoin\b", r["objectName"] or "", re.I):  # the creator of a coin is the ruler who issued it
                continue
            names = [n.replace("\\,", ",") for n in re.split(r"(?<!\\),(?! )|[|]", r["creator"] or "")]
            maker = join(n for n in names if n.strip() and not re.search(rf"\b{re.escape(n.split(' (')[0].strip())}\b", r["culture"] or ""))
            if maker:
                yield "Penn Museum", r["Record URL"], maker


def name_key(name):
    plain = "".join(c for c in unicodedata.normalize("NFKD", name.lower()) if c.isalpha() or c == " ")
    return frozenset(w for w in re.sub(r"\bal|[^a-z ]", "", plain).split() if len(w) > 1)


def walters(folder):
    """ The Walters' open data (art.csv, creators.csv). Its creators mix the maker with the poet, the
    publisher and the culture, so manuscripts take only the scribes and artists that the museum's
    manuscript descriptions (dw_tei/) name, and other artifacts only people with dates or a gender. """
    csv.field_size_limit(10 ** 9)
    everywhere, manuscripts = {}, {}
    for path in Path(folder, "dw_tei").glob("*_tei.xml"):
        here = manuscripts[path.name[1:].split("_")[0].lower()] = {}
        for m in re.finditer(r"<author[^>]*>(.*?)</author>|<respStmt[^>]*>\s*<resp[^>]*>([^<]*)</resp>(.*?)</respStmt>", path.read_text(encoding="utf-8"), re.S):
            role = "author" if m[1] is not None else m[2].strip().lower()
            if role in ("author", "scribe", "artist"):
                for name in re.findall(r'<name type="(?:authority|as-written|supplied)"[^>]*>([^<]+)', m[1] or m[3] or ""):
                    for known in (here, everywhere):
                        known.setdefault(name_key(name), set()).add(role)

    def roles(known, key):
        share, best = max(((len(key & k) / len(key | k), k) for k in known if k), key=lambda t: t[0], default=(0, None))
        return known[best] if share >= .5 else set()

    with open(Path(folder, "creators.csv"), encoding="utf-8-sig", newline="") as f:
        creators = {c["id"]: {k: v or "" for k, v in c.items() if k} for c in csv.DictReader(f)}
    with open(Path(folder, "art.csv"), encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            manuscript, names = re.match(r"W\.(\d+)", row["AccessionNumber"]), []
            for c in (creators[i] for i in (row["Creators"] or "").split("|") if i in creators):
                key, dated = name_key(c["name"]), bool(re.search(r"\d", c["date"]))
                role = manuscript and roles(manuscripts.get(manuscript[1], {}), key) or roles(everywhere, key)
                if manuscript or role == {"author"}:
                    keep = role & {"scribe", "artist"}
                elif row["Classification"] in ("Prints", ""):
                    keep = c["gender"] or dated and not c["name"].endswith("ya")
                else:
                    keep = c["gender"] or dated or c["date"] and not re.search(r"^Florentine|School|Workshop|family|[Uu]nidentified", c["name"])
                if keep:
                    names.append(re.sub(r"\((\w+), \1\)", r"(\1)", " ".join((c["name"] + c["date"]).split())))
            if join(names):
                yield "The Walters Art Museum", row["ResourceURL"], join(names)


def rijks(path):
    """ The Rijksmuseum records of the import, read while they still held dc:creator. """
    with open(path, encoding="utf-8") as f:
        for r in json.load(f):
            maker = join(n for n in r.get("creators") or [] if not re.search(r"^unknown$|-school$|Oostindische Compagnie", n))
            if maker:
                yield "Rijksmuseum", r["source_link"], maker


BRANLY_NOT = {"Editeur", "Imprimeur", "D'après", "Personne (ou inst.) représentée", "Représentation", "Ecole", "Elève", "?",
              "Inventeur", "Exécutant - opérateur", "Réalise le tirage", "Réalise l'héliogravure"}


def branly(path):
    """ Quai Branly's search records with their makers (/Record/ConX, role type 1). """
    link = "https://collections.quaibranly.fr/?action=search&field=/Record/ObjectNumber&label=N%C2%B0%20de%20gestion&value="
    with open(path, encoding="utf-8") as f:
        for r in (r for line in f for r in json.loads(line)["records"]):
            people, names = r.get("ConX") or [], []
            for c in people if isinstance(people, list) else [people]:
                name = " ".join((c.get("DisplayName") or "").split())
                if not name or c.get("RoleTypeID") != "1" or c.get("Role") in BRANLY_NOT or re.match(r"anonyme|inconnu|personne inconnue|non identifi", name, re.I):
                    continue
                # "Midjau-Midjawu, groupe Gunwinggu, moitié Dhuwa": the name, then what the museum adds to it.
                name = re.sub(r"[,.]? +(groupe .+)$", r" (\1)", name, flags=re.I)
                dates = (c.get("DisplayDate") or "").strip(" ()")
                names.append(("Attributed to " if c.get("Role") == "Attribué à" else "") + name + (f" ({dates})" if dates and "(" not in name else ""))
            if join(names):
                yield "Musée du quai Branly – Jacques Chirac", link + quote(f"[{r['ObjectNumber']}]", safe=""), join(names)


BERLIN_ROLES = {"Fotograf*in", "Schnitzer*in", "Objektkünstler*in", "Sänger*in", "Interpret*in", "Instrumentalist*in",
                "Instrumentalist & Sänger", "Interpret & Komponist", "Dirigent*in"}
# People among the record labels and the peoples that the two Berlin catalogues also list as makers (desk review).
BERLIN_MAKERS = {"Evaristo Muyinda", "Peter B. Jones"}
BERLIN_PEOPLE = {"Samuel Bourne", "Skeen & Co.", "Bourne & Shepherd", "Edward Taurines", "Topsy Napurrula Sampson", "Maisie Napangardi Granites",
                 "Lei Xiancai 雷獻彩", "Otto Schoefft", "Chaurasia, Hariprasad", "Mavila, Jean-Pierre", "Fylla, Marcelle", "Peter Sikuku's New Style Band",
                 "Konstantinos Andrikopoulos"}


def berlin_search(path):
    """ search.smb.museum: roles are explicit; the museum's own staff photographers ("seit 1989") made the picture, not the artifact. """
    with open(path, encoding="utf-8") as f:
        for r in map(json.loads, f):
            names = []
            for a in r["p"]:
                line = re.sub(r"^(Ausführung|Aufnahme|Herstellung): ", "", a.get("nameLine") or "")
                line = re.sub(r"^Werkstatt: ", "Workshop of ", line)
                bare = re.sub(r" \(.*", "", line)
                if (a.get("role") in BERLIN_ROLES or a.get("role") == "Hersteller*in" and bare in BERLIN_MAKERS) \
                        and not re.search(r"unbekannt|\(seit |Arne Psille|^\[", line):
                    names.append(line.replace("(*", "(born ") if "(*" in line else line)
            if join(names):
                yield "smb", r["id"].removeprefix("obj-"), join(names)


def berlin_digital(path):
    """ smb.museum-digital.de: the person of a "Created" or "Painted" event. """
    with open(path, encoding="utf-8") as f:
        for r in map(json.loads, f):
            name = " ".join((r.get("person_name") or "").split("\r")[0].split())
            if not name or r["event_type_en"] not in ("Created", "Painted") or "-Schule" in name:
                continue
            if r["institution_name"] == "Ethnologisches Museum" and re.sub(r" \(.*", "", name) not in BERLIN_PEOPLE:
                continue
            name = re.sub(r"^(?:Werkstatt|Atelier) (?:des |der )?", "Workshop of ", name).replace(", Künstler*in", "")
            yield "smb-digital", str(r["object_id"]), join([name])


JOCONDE_NOT = re.compile(r"population|centre de production|commanditaire|émetteur|éditeur|[ée]cole|fours de|comité|touareg|reine de|roi de|empereur|indétermin|ethnie|culture|compagnie des indes|modèle|d['’]après|ap\.? ?J|av\.? ?J|donateur|collecteur|auteur du texte", re.I)


def joconde(path):
    """ The French ministry's Joconde base: "Duchemin Georges Jacques (1911-1994);anonyme". """
    with open(path, encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            names = []
            for part in re.split(r";(?![^()]*\))", r.get("Auteur") or ""):
                # "(1935-. u2026)" and "(1931-....)" stand for a maker who is alive.
                part = re.sub(r"-[ .]*(?:u2026)?[ .]*\)", "-)", " ".join(part.split()).lstrip("#"))
                if JOCONDE_NOT.search(part) or re.match(r"(anonym|inconnu)", part, re.I):
                    continue
                name = re.sub(r" ?\((?!\D{0,12}\d)[^)]*\)", "", part).strip()
                # One bare word is as often a people ("Ngbandi") or a dynasty as a person.
                if not name or " " not in name and name == part:
                    continue
                names.append(("Attributed to " if re.search(r"attrib", part, re.I) else "") + name)
            if join(names):
                yield "joconde", r["Reference"], join(names)


def weltmuseum(path):
    """ The Weltmuseum's artifact pages: photographer, artist and manufacturer. "Unbekannter Meister der Luba"
    names a people and nobody; Folkwang is the publisher of the prints. """
    with open(path, encoding="utf-8") as f:
        for r in map(json.loads, f):
            names = []
            for _, name in r.get("makers") or []:
                if re.match(r"unbekannt|folkwang$", name, re.I):
                    continue
                # "Otto Finsch , ? (1839 …)": the museum doubts it.
                name = re.sub(r"\s*,?\s*\?+(?= \(|$)", " (?)", " ".join(name.split()))
                names.append(re.sub(r"^Werkstatt ", "Workshop of ", name))
            if join(names):
                yield "Weltmuseum Wien", r["url"], join(names)


def smithsonian(folder):
    for unit, roles in SMITHSONIAN.items():
        for path in glob.glob(os.path.join(folder, unit, "*.txt")):
            for line in open(path, encoding="utf-8"):
                if not line.strip():
                    continue
                content = json.loads(line)["content"]
                key = content.get("descriptiveNonRepeating", {}).get("record_ID")
                names = [("Attributed to " if n["label"] == "Attributed to" else "") + details(n["content"])
                         for n in content.get("freetext", {}).get("name", []) if n["label"] in roles]
                if key and join(names):
                    yield "smithsonian", key, join(names)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--cma")
    p.add_argument("--smithsonian")
    p.add_argument("--met")
    p.add_argument("--aic")
    p.add_argument("--louvre")
    p.add_argument("--penn")
    p.add_argument("--walters")
    p.add_argument("--berlin-search")
    p.add_argument("--berlin-digital")
    p.add_argument("--branly")
    p.add_argument("--rijks")
    p.add_argument("--joconde")
    p.add_argument("--weltmuseum")
    p.add_argument("--apply", action="store_true")
    p.add_argument("--backup")
    args = p.parse_args()
    if args.apply and not args.backup:
        p.error("--apply needs --backup")
    found = (list(cleveland(args.cma)) if args.cma else []) + (list(smithsonian(args.smithsonian)) if args.smithsonian else [])
    found = list(dict.fromkeys(found + (list(met(args.met)) if args.met else []) + (list(chicago(args.aic)) if args.aic else [])
                               + [row for read, path in ((louvre, args.louvre), (penn, args.penn), (walters, args.walters), (berlin_search, args.berlin_search), (berlin_digital, args.berlin_digital), (branly, args.branly), (rijks, args.rijks), (joconde, args.joconde), (weltmuseum, args.weltmuseum)) if path for row in read(path)]))
    conn = get_conn()
    try:
        with conn.cursor() as cur:
            cur.execute("CREATE TEMP TABLE found (museum text, key text, maker text)")
            cur.executemany("INSERT INTO found VALUES (%s, %s, %s)", found)
            cur.execute("ANALYZE found")
            cur.execute("""CREATE TEMP TABLE plan AS
                WITH open AS (SELECT id, source_link, institution_name, maker, geocoding_notes FROM museum_objects
                              WHERE COALESCE(review_status, '') <> 'verified')
                SELECT o.id, o.source_link, o.institution_name, o.maker AS old, f.maker FROM open o
                  JOIN found f ON f.museum = o.institution_name AND f.key = o.source_link
                 WHERE o.maker IS DISTINCT FROM f.maker
                UNION ALL
                SELECT o.id, o.source_link, o.institution_name, o.maker, f.maker FROM open o
                  JOIN found f ON f.museum = 'smithsonian' AND f.key = substring(o.geocoding_notes from '^\\[smithsonian\\] record (\\S+?);')
                 WHERE o.geocoding_notes LIKE '[smithsonian]%' AND o.maker IS DISTINCT FROM f.maker
                UNION ALL
                SELECT o.id, o.source_link, o.institution_name, o.maker, f.maker FROM open o
                  JOIN found f ON f.museum = 'joconde' AND o.source_link = 'https://pop.culture.gouv.fr/notice/joconde/' || f.key
                 WHERE o.maker IS DISTINCT FROM f.maker
                UNION ALL
                SELECT o.id, o.source_link, o.institution_name, o.maker, f.maker FROM open o
                  JOIN found f ON f.museum = 'smb'
                   AND f.key = substring(o.source_link from '^https://(?:id|search)[.]smb[.]museum/object/(?:obj-)?([0-9]+)$')
                 WHERE o.maker IS DISTINCT FROM f.maker
                UNION ALL
                SELECT o.id, o.source_link, o.institution_name, o.maker, f.maker FROM open o
                  JOIN found f ON f.museum = 'smb-digital'
                   AND f.key = substring(o.source_link from '^https://smb[.]museum-digital[.]de/object/([0-9]+)$')
                 WHERE o.maker IS DISTINCT FROM f.maker""")
            cur.execute("SELECT id, source_link, institution_name, old, maker FROM plan")
            rows = cur.fetchall()
            for museum, n in Counter(r[2] for r in rows).most_common():
                print(f"{n:>6}  {museum}")
            for r in sorted(rows, key=lambda r: hash(r[1]))[:25]:
                print(f"  {r[2][:28]:28}  {r[4][:120]}")
            print("hedges:", Counter(m[0].strip() for r in rows for m in [re.match(r"[\w ]+? (?:to|of|by|after|from)(?= )", r[4])] if m).most_common(40))
            print("longest:", max((r[4] for r in rows), key=len, default="")[:400])
            cur.execute("UPDATE museum_objects o SET maker = p.maker FROM plan p WHERE p.id = o.id")
        if args.apply:
            with open(args.backup, "x", encoding="utf-8") as f:
                json.dump([dict(zip(("id", "source_link", "institution_name", "maker"), r[:4])) for r in rows], f, ensure_ascii=False)
            conn.commit()
            print("Committed.")
        else:
            conn.rollback()
            print("Dry run — rolled back.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
